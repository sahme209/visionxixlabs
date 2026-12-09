/**
 * Applies the incident autopilot's plan: publishes, updates and resolves automatic incidents
 * on /status and records each in the audit log. Best-effort per action, so one failed write
 * never blocks the status sample.
 */
import "server-only";
import { prisma } from "@/lib/db";
import { logAudit } from "@/lib/security/auditLog";
import type { StatusComponent, StatusVerdict } from "./publicStatusBuilder";
import { notifyStatusSubscribers } from "./subscriptions.server";
import { activeMaintenance } from "./maintenance.server";
import { componentsInMaintenance } from "./maintenance";
import { INCIDENT_AUTOPILOT_ACTOR, opensHeldForUnreadMaintenance, planIncidentActions, type IncidentAction } from "./incidentAutopilot";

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
    try {
      if (a.kind === "open") {
        const created = await prisma.statusIncident.create({ data: { title: a.title, impact: a.impact, status: "investigating", components: [a.componentId], createdByUserId: actor, updates: { create: { status: "investigating", body: a.body, createdByUserId: actor } } } });
        await logAudit({ action: "status_incident_auto_opened", actor: "system", metadata: { incidentId: created.id, componentId: a.componentId, impact: a.impact } });
        await notifyStatusSubscribers(created.id, "opened").catch(() => undefined);
      } else if (a.kind === "update") {
        await prisma.statusIncident.update({ where: { id: a.incidentId }, data: { status: a.status, ...(a.impact ? { impact: a.impact } : {}), updates: { create: { status: a.status, body: a.body, createdByUserId: actor } } } });
        await logAudit({ action: "status_incident_auto_updated", actor: "system", metadata: { incidentId: a.incidentId, status: a.status, impact: a.impact ?? null } });
        await notifyStatusSubscribers(a.incidentId, "updated").catch(() => undefined);
      } else {
        await prisma.statusIncident.update({ where: { id: a.incidentId }, data: { status: "resolved", resolvedAt: new Date(), updates: { create: { status: "resolved", body: a.body, createdByUserId: actor } } } });
        await logAudit({ action: "status_incident_auto_resolved", actor: "system", metadata: { incidentId: a.incidentId } });
        await notifyStatusSubscribers(a.incidentId, "resolved").catch(() => undefined);
      }
    } catch { /* best-effort; the next hourly sample plans again */ }
  }
  return actions;
}
