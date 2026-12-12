import "server-only";
/**
 * V19 Watch heartbeats, stored. Composes watchHeartbeats.ts (pure) with Prisma and the shared Watch alert delivery.
 * The ping path and the sweep are best-effort and never throw; a missing table (before the migration) reads as
 * "not installed", never as "no heartbeats".
 */
import { createHash, randomBytes } from "node:crypto";
import { prisma } from "@/lib/db";
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";
import { deliverWatchMessage } from "./watchOutageStore";
import { HEARTBEATS_PER_SERVICE, PING_GAP_MS, TOKEN_RE, heartbeatState, heartbeatStep, pingUrl, renderHeartbeatAlert, validateHeartbeat, type HeartbeatState, type PingKind } from "./watchHeartbeats";

const DAY = 86_400_000;
const PING_RETENTION_DAYS = 30;
const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
type Ctx = { organizationId: string; userId: string };
type Row = { id: string; organizationId: string; serviceId: string; name: string; everyMinutes: number; graceMinutes: number; enabled: boolean; createdAt: Date; lastOkAt: Date | null; lastFailAt: Date | null; lastPingAt: Date | null; state: string; downSince: Date | null };

const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");
const missingTable = (e: unknown) => (e as { code?: string })?.code === "P2021";

function origin(): string {
  try { if (process.env.NEXTAUTH_URL) return new URL(process.env.NEXTAUTH_URL).origin; } catch { /* default */ }
  return "https://visionxixlabs.com";
}

async function audit(organizationId: string, actorUserId: string | null, kind: string, subjectId: string, summary: string, detailJson?: Record<string, unknown>, outcome?: "success" | "error") {
  try { await appendAuditEvent(prisma as unknown as AuditEventRepo, { organizationId, kind, subjectKind: "watch_service", subjectId, summary, actorUserId, ...(outcome ? { outcome } : {}), ...(detailJson ? { detailJson } : {}) }); } catch { /* best-effort */ }
}

// ---------- managing ----------

export async function saveHeartbeat(ctx: Ctx, serviceId: string, id: string | null, raw: Record<string, unknown>): Promise<{ ok: true; id: string; pingUrl?: string } | { ok: false; error: string }> {
  if (!ID_RE.test(serviceId) || (id && !ID_RE.test(id))) return { ok: false, error: "not_found" };
  const v = validateHeartbeat(raw);
  if (!v.ok) return v;
  const service = await prisma.watchService.findFirst({ where: { id: serviceId, organizationId: ctx.organizationId }, select: { id: true } });
  if (!service) return { ok: false, error: "not_found" };
  try {
    if (id) {
      const r = await prisma.watchHeartbeat.updateMany({ where: { id, serviceId, organizationId: ctx.organizationId }, data: { name: v.value.name, everyMinutes: v.value.everyMinutes, graceMinutes: v.value.graceMinutes, enabled: v.value.enabled } });
      if (r.count !== 1) return { ok: false, error: "not_found" };
      await audit(ctx.organizationId, ctx.userId, "watch.heartbeat_updated", serviceId, `Heartbeat "${v.value.name}" changed`, { heartbeatId: id, everyMinutes: v.value.everyMinutes, graceMinutes: v.value.graceMinutes, enabled: v.value.enabled });
      return { ok: true, id };
    }
    if ((await prisma.watchHeartbeat.count({ where: { serviceId, organizationId: ctx.organizationId } })) >= HEARTBEATS_PER_SERVICE) return { ok: false, error: "too_many_heartbeats" };
    const token = `hb_${randomBytes(24).toString("base64url")}`;
    const row = await prisma.watchHeartbeat.create({ data: { organizationId: ctx.organizationId, serviceId, name: v.value.name, everyMinutes: v.value.everyMinutes, graceMinutes: v.value.graceMinutes, enabled: v.value.enabled, tokenHash: hashToken(token), createdByUserId: ctx.userId } });
    await audit(ctx.organizationId, ctx.userId, "watch.heartbeat_created", serviceId, `Heartbeat "${v.value.name}" added`, { heartbeatId: row.id, everyMinutes: v.value.everyMinutes, graceMinutes: v.value.graceMinutes });
    // The address is shown once: only its hash is kept.
    return { ok: true, id: row.id, pingUrl: pingUrl(origin(), token) };
  } catch (e) {
    return { ok: false, error: missingTable(e) ? "heartbeats_not_installed" : "heartbeat_not_saved" };
  }
}

/** A new address; the old one stops working at once. */
export async function rotateHeartbeat(ctx: Ctx, id: string): Promise<{ ok: true; pingUrl: string } | { ok: false; error: string }> {
  if (!ID_RE.test(id)) return { ok: false, error: "not_found" };
  const token = `hb_${randomBytes(24).toString("base64url")}`;
  const r = await prisma.watchHeartbeat.updateMany({ where: { id, organizationId: ctx.organizationId }, data: { tokenHash: hashToken(token) } }).catch(() => ({ count: 0 }));
  if (r.count !== 1) return { ok: false, error: "not_found" };
  const row = await prisma.watchHeartbeat.findFirst({ where: { id }, select: { serviceId: true, name: true } });
  await audit(ctx.organizationId, ctx.userId, "watch.heartbeat_rotated", row?.serviceId ?? id, `Heartbeat "${row?.name ?? id}" got a new address`, { heartbeatId: id });
  return { ok: true, pingUrl: pingUrl(origin(), token) };
}

export async function deleteHeartbeat(ctx: Ctx, id: string): Promise<boolean> {
  if (!ID_RE.test(id)) return false;
  const row = await prisma.watchHeartbeat.findFirst({ where: { id, organizationId: ctx.organizationId }, select: { serviceId: true, name: true } }).catch(() => null);
  if (!row) return false;
  await prisma.watchHeartbeat.deleteMany({ where: { id, organizationId: ctx.organizationId } });
  await prisma.watchHeartbeatPing.deleteMany({ where: { heartbeatId: id } }).catch(() => undefined);
  await audit(ctx.organizationId, ctx.userId, "watch.heartbeat_deleted", row.serviceId, `Heartbeat "${row.name}" removed`, { heartbeatId: id });
  return true;
}

/** With a service: its heartbeats go too. Best-effort. */
export async function deleteServiceHeartbeats(organizationId: string, serviceId: string): Promise<void> {
  try {
    const ids = (await prisma.watchHeartbeat.findMany({ where: { serviceId, organizationId }, select: { id: true } })).map((h) => h.id);
    await prisma.watchHeartbeatPing.deleteMany({ where: { heartbeatId: { in: ids } } });
    await prisma.watchHeartbeat.deleteMany({ where: { serviceId, organizationId } });
  } catch { /* table may be missing before the migration */ }
}

// ---------- deciding and alerting ----------

/** Moves the stored state with compare-and-swap, so a ping and the sweep at once alert only once. */
async function settle(row: Row, now: Date): Promise<"down" | "recovered" | "none"> {
  if (!row.enabled) return "none";
  const previous = row.state as HeartbeatState;
  const next = heartbeatState(row, now);
  if (next === previous) return "none";
  const step = heartbeatStep(previous, next);
  const downSince = step === "down" ? now : step === "recovered" ? null : row.downSince;
  const moved = await prisma.watchHeartbeat.updateMany({ where: { id: row.id, state: previous }, data: { state: next, downSince } });
  if (moved.count !== 1 || step === "none") return "none";
  await announce(row, step, next, now);
  return step;
}

async function announce(row: Row, step: "down" | "recovered", reason: HeartbeatState, now: Date) {
  const service = await prisma.watchService.findFirst({ where: { id: row.serviceId, organizationId: row.organizationId }, select: { id: true, name: true, environmentId: true } }).catch(() => null);
  if (!service) return;
  const environment = await prisma.environment.findFirst({ where: { id: service.environmentId, organizationId: row.organizationId }, select: { name: true } }).catch(() => null);
  const message = renderHeartbeatAlert({ id: row.id, state: step, reason, service: service.name, environment: environment?.name ?? "an environment", heartbeat: row.name, everyMinutes: row.everyMinutes, graceMinutes: row.graceMinutes, lastOkAt: row.lastOkAt, url: `${origin()}/control/watch#watch-${service.id}`, at: now });
  const delivered = await deliverWatchMessage(row.organizationId, service.id, message, now);
  const kind = step === "recovered" ? "watch.heartbeat_recovered" : reason === "failed" ? "watch.heartbeat_failed" : "watch.heartbeat_late";
  await audit(row.organizationId, null, kind, service.id, message.subject, { heartbeatId: row.id, delivered }, step === "down" ? "error" : "success");
}

/** A ping from a job. Unknown or malformed tokens answer "unknown" (404) with nothing stored. */
export async function recordPing(token: string, kind: PingKind, now = new Date()): Promise<"ok" | "unknown" | "unavailable"> {
  if (!TOKEN_RE.test(token)) return "unknown";
  try {
    const row = await prisma.watchHeartbeat.findUnique({ where: { tokenHash: hashToken(token) } });
    if (!row) return "unknown";
    // A tight loop is answered but not stored, so it can't fill the table or move the state faster than people can read it.
    if (row.lastPingAt && now.getTime() - row.lastPingAt.getTime() < PING_GAP_MS) return "ok";
    const data = { lastPingAt: now, ...(kind === "ok" ? { lastOkAt: now } : kind === "fail" ? { lastFailAt: now } : {}) };
    await prisma.watchHeartbeat.update({ where: { id: row.id }, data });
    await prisma.watchHeartbeatPing.create({ data: { organizationId: row.organizationId, heartbeatId: row.id, kind, at: now } }).catch(() => undefined);
    if (kind !== "start") await settle({ ...row, ...data }, now);
    return "ok";
  } catch {
    return "unavailable";
  }
}

/** From the Watch cron: heartbeats whose time ran out turn late and alert. Never throws. */
export async function sweepHeartbeats(now = new Date()): Promise<{ late: number; pruned: number }> {
  let late = 0;
  try {
    const rows = await prisma.watchHeartbeat.findMany({ where: { enabled: true, state: { in: ["waiting", "up"] } }, take: 2000 });
    for (const row of rows) if ((await settle(row, now).catch(() => "none")) === "down") late += 1;
  } catch { /* table may be missing before the migration */ }
  const pruned = await prisma.watchHeartbeatPing.deleteMany({ where: { at: { lt: new Date(now.getTime() - PING_RETENTION_DAYS * DAY) } } }).then((r) => r.count, () => 0);
  return { late, pruned };
}

// ---------- reading ----------

export type HeartbeatView = { id: string; serviceId: string; name: string; everyMinutes: number; graceMinutes: number; enabled: boolean; state: HeartbeatState; lastOkAt: string | null; lastFailAt: string | null; downSince: string | null; dueBy: string; pings: Array<{ kind: string; at: string }> };

/** Null when unreadable (for example before the migration): the board says so, never "no heartbeats". */
export async function readHeartbeats(organizationId: string, now = new Date()): Promise<HeartbeatView[] | null> {
  try {
    const rows = await prisma.watchHeartbeat.findMany({ where: { organizationId }, orderBy: { createdAt: "asc" }, take: 500 });
    const pings = rows.length ? await prisma.watchHeartbeatPing.findMany({ where: { heartbeatId: { in: rows.map((r) => r.id) }, at: { gte: new Date(now.getTime() - 7 * DAY) } }, orderBy: { at: "desc" }, take: 2000, select: { heartbeatId: true, kind: true, at: true } }) : [];
    return rows.map((r) => ({
      id: r.id, serviceId: r.serviceId, name: r.name, everyMinutes: r.everyMinutes, graceMinutes: r.graceMinutes, enabled: r.enabled,
      // Shown as V19 would decide now, so a heartbeat that just ran out reads late before the next sweep.
      state: r.enabled ? heartbeatState(r, now) : (r.state as HeartbeatState),
      lastOkAt: r.lastOkAt?.toISOString() ?? null, lastFailAt: r.lastFailAt?.toISOString() ?? null, downSince: r.downSince?.toISOString() ?? null,
      dueBy: new Date((r.lastOkAt ?? r.createdAt).getTime() + (r.everyMinutes + r.graceMinutes) * 60_000).toISOString(),
      pings: pings.filter((p) => p.heartbeatId === r.id).slice(0, 24).map((p) => ({ kind: p.kind, at: p.at.toISOString() })),
    }));
  } catch { return null; }
}
