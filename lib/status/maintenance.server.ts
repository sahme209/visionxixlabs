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

/** What one 5-minute run did. `unread`: the windows could not be read, so nothing started or completed. */
export type MaintenanceRun = { started: number; completed: number; reminders: number; noticesFailed: number; unread: boolean };

/**
 * The 5-minute run: starts windows whose time has come, completes ones that are over and sends
 * the one-hour reminder. Best-effort per window; returns what happened.
 *
 * A notice is claimed before it is sent, so two runs never send it twice, and it is never sent
 * again by a later run: some subscribers may already have it. When sending fails after the
 * claim, the run records `status_maintenance_notice_failed` instead of passing over it in
 * silence, so the founder automation log says who may not have been told. A failed read of the
 * windows is recorded as `status_maintenance_unread` and returned as `unread`, never as a run
 * with nothing to do.
 */
export async function runMaintenance(now = new Date()): Promise<MaintenanceRun> {
  const out: MaintenanceRun = { started: 0, completed: 0, reminders: 0, noticesFailed: 0, unread: false };
  if (process.env.STATUS_MAINTENANCE === "off") return out;
  let raw;
  try {
    raw = await prisma.statusMaintenance.findMany({
      where: { status: { in: ["scheduled", "in_progress"] }, scheduledFor: { lte: new Date(now.getTime() + 2 * 3_600_000) } },
      select: { id: true, title: true, status: true, components: true, scheduledFor: true, scheduledUntil: true, notices: true },
      // Earliest first, so a long backlog can never keep the window due now out of the run.
      orderBy: { scheduledFor: "asc" },
      take: 50,
    });
  } catch {
    out.unread = true;
    await audit("status_maintenance_unread", {});
    return out;
  }
  const rows: MaintenanceRow[] = raw.map((r) => ({ ...r, components: comps(r.components), notices: readNotices(r.notices) }));
  const state = new Map(rows.map((r) => [r.id, { status: r.status, notices: r.notices }]));
  const send = async (id: string, notice: MaintenanceNotice) => {
    try { await notifyMaintenance(id, notice, now); } catch {
      out.noticesFailed++;
      await audit("status_maintenance_notice_failed", { maintenanceId: id, notice });
    }
  };
  for (const a of planMaintenance(rows, now)) {
    const cur = state.get(a.id)!;
    try {
      if (a.kind === "start") {
        if (!(await claimNotice(a.id, "started", cur, { status: "in_progress", startedAt: now }))) continue;
        state.set(a.id, { status: "in_progress", notices: [...cur.notices, "started"] });
        out.started++;
        await audit("status_maintenance_started", { maintenanceId: a.id });
        await send(a.id, "started");
      } else if (a.kind === "complete") {
        if (!(await claimNotice(a.id, "completed", cur, { status: "completed", completedAt: now }))) continue;
        state.set(a.id, { status: "completed", notices: [...cur.notices, "completed"] });
        out.completed++;
        await audit("status_maintenance_completed", { maintenanceId: a.id });
        await send(a.id, "completed");
      } else {
        if (!(await claimNotice(a.id, a.notice, cur))) continue;
        state.set(a.id, { status: cur.status, notices: [...cur.notices, a.notice] });
        out.reminders++;
        await send(a.id, a.notice);
      }
    } catch { /* the claim failed, so nothing changed: the next run plans this window again */ }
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
