/**
 * Scheduled maintenance I/O: announce, cancel and the 5-minute run that starts and completes
 * windows on schedule and emails subscribers. Every state change is a conditional write, so two
 * overlapping runs can never start a window twice or send the same notice twice.
 */
import "server-only";
import { prisma } from "@/lib/db";
import { logAudit } from "@/lib/security/auditLog";
import { SITE } from "@/lib/supportAgent/replies";
import { emailActiveSubscribers, recordFanout } from "./subscriptions.server";
import { maintenanceEventData } from "./statusWebhooks";
import { queueStatusWebhooks } from "./statusWebhooks.server";
import { componentLabel } from "./statusComponents";
import {
  maintenanceEmail, planMaintenance, readNotices, reminderRedundant, windowProblem,
  type MaintenanceNotice, type MaintenanceRow, type NewMaintenance,
} from "./maintenance";

const audit = async (action: string, metadata: Record<string, unknown>) => {
  try { await logAudit({ action, actor: "system", metadata }); } catch { /* best-effort */ }
};

const comps = (raw: unknown): string[] => (Array.isArray(raw) ? raw.filter((x): x is string => typeof x === "string") : []);

/** Queues the status.maintenance_updated webhook and emails subscribers one notice for one window. Best-effort; returns how many emails were sent. */
export async function notifyMaintenance(id: string, notice: MaintenanceNotice, now = new Date()): Promise<number> {
  const m = await prisma.statusMaintenance.findUnique({ where: { id }, select: { id: true, title: true, body: true, components: true, scheduledFor: true, scheduledUntil: true } });
  if (!m) return 0;
  await queueStatusWebhooks("status.maintenance_updated", maintenanceEventData({
    notice,
    maintenance: { id: m.id, title: m.title, body: m.body, components: comps(m.components), scheduledFor: m.scheduledFor.toISOString(), scheduledUntil: m.scheduledUntil.toISOString() },
    siteUrl: SITE,
  }), { maintenanceId: id, notice }).catch(() => undefined);
  const out = await emailActiveSubscribers((unsubscribeUrl) => maintenanceEmail({
    notice,
    maintenance: { ...m, componentLabels: comps(m.components).map(componentLabel) },
    siteUrl: SITE,
    unsubscribeUrl,
  }), now, undefined, comps(m.components), `${id}:${notice}`);
  await recordFanout({ maintenanceId: id, kind: `maintenance_${notice}`, ...(out.unread ? { unreadPart: "subscribers" } : {}) }, out);
  return out.sent;
}

export type AnnounceResult = { ok: true; id: string } | { ok: false; error: ReturnType<typeof windowProblem> & string };

/** Announces a window; subscribers are told after the caller responds (see `after` in the route). */
export async function announceMaintenance(input: NewMaintenance, userId: string, now = new Date()): Promise<AnnounceResult> {
  const problem = windowProblem(input, now);
  if (problem) return { ok: false, error: problem };
  // An announcement inside the reminder hour already says it starts soon.
  const notices: MaintenanceNotice[] = reminderRedundant(now, input.scheduledFor) ? ["scheduled", "reminder"] : ["scheduled"];
  const row = await prisma.statusMaintenance.create({
    data: { title: input.title, body: input.body, components: input.components, scheduledFor: input.scheduledFor, scheduledUntil: input.scheduledUntil, notices, createdByUserId: userId },
    select: { id: true },
  });
  await audit("status_maintenance_scheduled", { maintenanceId: row.id, components: input.components, scheduledFor: input.scheduledFor.toISOString(), scheduledUntil: input.scheduledUntil.toISOString() });
  return { ok: true, id: row.id };
}

/** Cancels a window that has not completed. Returns false when there was nothing to cancel. */
export async function cancelMaintenance(id: string, userId: string, now = new Date()): Promise<boolean> {
  const res = await prisma.statusMaintenance.updateMany({ where: { id, status: { in: ["scheduled", "in_progress"] } }, data: { status: "cancelled", completedAt: now } });
  if (res.count !== 1) return false;
  await audit("status_maintenance_cancelled", { maintenanceId: id, userId });
  return true;
}

async function claimNotice(id: string, notice: MaintenanceNotice, from: { status: string; notices: MaintenanceNotice[] }, data: Record<string, unknown> = {}): Promise<boolean> {
  if (from.notices.includes(notice)) return false;
  // Matching the exact notices we read makes this a compare-and-set.
  const res = await prisma.statusMaintenance.updateMany({
    where: { id, status: from.status, notices: { equals: from.notices } },
    data: { ...data, notices: [...from.notices, notice] },
  });
  return res.count === 1;
}

/**
 * The 5-minute run: starts windows whose time has come, completes ones that are over and sends
 * the one-hour reminder. Best-effort per window; returns what happened.
 */
export async function runMaintenance(now = new Date()): Promise<{ started: number; completed: number; reminders: number }> {
  const out = { started: 0, completed: 0, reminders: 0 };
  if (process.env.STATUS_MAINTENANCE === "off") return out;
  const raw = await prisma.statusMaintenance.findMany({
    where: { status: { in: ["scheduled", "in_progress"] }, scheduledFor: { lte: new Date(now.getTime() + 2 * 3_600_000) } },
    select: { id: true, title: true, status: true, components: true, scheduledFor: true, scheduledUntil: true, notices: true },
    take: 50,
  });
  const rows: MaintenanceRow[] = raw.map((r) => ({ ...r, components: comps(r.components), notices: readNotices(r.notices) }));
  const state = new Map(rows.map((r) => [r.id, { status: r.status, notices: r.notices }]));
  for (const a of planMaintenance(rows, now)) {
    const cur = state.get(a.id)!;
    try {
      if (a.kind === "start") {
        if (!(await claimNotice(a.id, "started", cur, { status: "in_progress", startedAt: now }))) continue;
        state.set(a.id, { status: "in_progress", notices: [...cur.notices, "started"] });
        out.started++;
        await audit("status_maintenance_started", { maintenanceId: a.id });
        await notifyMaintenance(a.id, "started", now);
      } else if (a.kind === "complete") {
        if (!(await claimNotice(a.id, "completed", cur, { status: "completed", completedAt: now }))) continue;
        state.set(a.id, { status: "completed", notices: [...cur.notices, "completed"] });
        out.completed++;
        await audit("status_maintenance_completed", { maintenanceId: a.id });
        await notifyMaintenance(a.id, "completed", now);
      } else {
        if (!(await claimNotice(a.id, a.notice, cur))) continue;
        state.set(a.id, { status: cur.status, notices: [...cur.notices, a.notice] });
        out.reminders++;
        await notifyMaintenance(a.id, a.notice, now);
      }
    } catch { /* best-effort; the next run plans again */ }
  }
  return out;
}

/** Windows in progress now, for the incident autopilot. */
export async function activeMaintenance(now = new Date()) {
  const rows = await prisma.statusMaintenance.findMany({
    where: { status: { in: ["scheduled", "in_progress"] }, scheduledFor: { lte: now }, scheduledUntil: { gt: now } },
    select: { status: true, components: true, scheduledFor: true, scheduledUntil: true },
  });
  return rows.map((r) => ({ ...r, components: comps(r.components) }));
}
