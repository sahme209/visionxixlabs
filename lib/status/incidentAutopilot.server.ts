/**
 * Applies the incident autopilot's plan: publishes, updates and resolves automatic incidents
 * on /status and records each in the audit log. One failed action never blocks the others or the
 * status sample, and is recorded as status_incident_auto_action_failed (step write or notify).
 */
import "server-only";
import { prisma } from "@/lib/db";
import { logAudit } from "@/lib/security/auditLog";
import type { StatusComponent, StatusVerdict } from "./publicStatusBuilder";
import { notifyStatusSubscribers } from "./subscriptions.server";
import { activeMaintenance } from "./maintenance.server";
import { componentsInMaintenance } from "./maintenance";
import { INCIDENT_AUTOPILOT_ACTOR, opensHeldForUnreadMaintenance, planIncidentActions, type IncidentAction } from "./incidentAutopilot";

async function record(action: string, metadata: Record<string, unknown>): Promise<void> {
  try { await logAudit({ action, actor: "system", metadata }); } catch { /* best-effort */ }
}

export async function runIncidentAutopilot(input: { current: readonly StatusComponent[]; previousComponents: unknown }): Promise<IncidentAction[]> {
  if (process.env.STATUS_INCIDENT_AUTOPILOT === "off") return [];
  const previous = new Map<string, StatusVerdict>();
  if (Array.isArray(input.previousComponents)) {
    for (const c of input.previousComponents as Array<{ id?: unknown; verdict?: unknown }>) {
      if (typeof c?.id === "string" && typeof c?.verdict === "string") previous.set(c.id, c.verdict as StatusVerdict);
    }
  }
  const open = await prisma.statusIncident.findMany({ where: { resolvedAt: null }, select: { id: true, title: true, impact: true, status: true, components: true, createdByUserId: true } });
  // A failed maintenance read is unknown, not "no planned work": opening an incident (and
  // emailing subscribers) for a component that is in a maintenance window would be wrong.
  let maintenance: Set<string> | null;
  try { maintenance = componentsInMaintenance(await activeMaintenance(), new Date()); } catch { maintenance = null; }
  const plan = {
    current: input.current,
    previous,
    open: open.map((i) => ({ ...i, components: Array.isArray(i.components) ? (i.components as unknown[]).filter((x): x is string => typeof x === "string") : [] })),
  };
  const actions = planIncidentActions({ ...plan, maintenance });
  if (maintenance === null) {
    const held = opensHeldForUnreadMaintenance(plan);
    if (held.length > 0) {
      try { await logAudit({ action: "status_incident_auto_open_held", actor: "system", metadata: { componentIds: held, reason: "maintenance_unreadable" } }); } catch { /* best-effort */ }
    }
  }
  const actor = INCIDENT_AUTOPILOT_ACTOR;
  for (const a of actions) {
    const ref = a.kind === "open" ? { componentId: a.componentId } : { incidentId: a.incidentId };
    let incidentId: string;
    try {
      if (a.kind === "open") {
        incidentId = (await prisma.statusIncident.create({ data: { title: a.title, impact: a.impact, status: "investigating", components: [a.componentId], createdByUserId: actor, updates: { create: { status: "investigating", body: a.body, createdByUserId: actor } } } })).id;
      } else if (a.kind === "update") {
        incidentId = a.incidentId;
        await prisma.statusIncident.update({ where: { id: a.incidentId }, data: { status: a.status, ...(a.impact ? { impact: a.impact } : {}), updates: { create: { status: a.status, body: a.body, createdByUserId: actor } } } });
      } else {
        incidentId = a.incidentId;
        await prisma.statusIncident.update({ where: { id: a.incidentId }, data: { status: "resolved", resolvedAt: new Date(), updates: { create: { status: "resolved", body: a.body, createdByUserId: actor } } } });
      }
    } catch {
      // The status page did not change; the next hourly sample plans this action again.
      await record("status_incident_auto_action_failed", { kind: a.kind, step: "write", ...ref });
      continue;
    }
    if (a.kind === "open") await record("status_incident_auto_opened", { incidentId, componentId: a.componentId, impact: a.impact });
    else if (a.kind === "update") await record("status_incident_auto_updated", { incidentId, status: a.status, impact: a.impact ?? null });
    else await record("status_incident_auto_resolved", { incidentId });
    const notice = a.kind === "open" ? "opened" : a.kind === "update" ? "updated" : "resolved";
    try { await notifyStatusSubscribers(incidentId, notice); } catch {
      // The incident is on the status page, but its emails and webhooks may not have gone out.
      // Not retried: some subscribers may already have it.
      await record("status_incident_auto_action_failed", { kind: a.kind, step: "notify", incidentId, ...ref });
    }
  }
  return actions;
}
