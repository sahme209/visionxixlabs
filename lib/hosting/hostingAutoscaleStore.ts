import "server-only";
/**
 * Applies autoscaling (hostingAutoscale.ts) when a server checks in: at most once a minute per environment, from
 * the last 10 minutes of what that server reported. A change sets the target's `instances` (compare-and-swap on
 * the old count) and is recorded as `hosting.autoscaled`; the agent starts or stops copies at once.
 */
import { prisma } from "@/lib/db";
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";
import { autoscaleDecision, autoscaleOf, DOWN_MINUTES, type AutoscaleMinute } from "@/lib/hosting/hostingAutoscale";

const checkedAt = new Map<string, number>();

export interface AutoscaleTarget { id: string; slot: string; appId: string | null; environmentId: string; instances: number; cpuLimit: number | null; memoryLimitMb: number | null; autoscale: unknown; autoscaledAt: Date | null }

const minuteKey = (d: Date) => Math.floor(d.getTime() / 60_000);

/** Returns the targets whose number of copies changed, with the new count. */
export async function autoscaleServer(server: { id: string; organizationId: string }, targets: AutoscaleTarget[], ctx: { busySlots: Set<string>; diskApps: Set<string> }, now = new Date()): Promise<Map<string, number>> {
  const changed = new Map<string, number>();
  const due = targets.filter((t) => {
    if (!autoscaleOf(t.autoscale) || (t.appId && ctx.diskApps.has(t.appId))) return false;
    if (now.getTime() - (checkedAt.get(t.id) ?? 0) < 55_000) return false;
    checkedAt.set(t.id, now.getTime());
    return true;
  });
  if (!due.length) return changed;
  const from = new Date(now.getTime() - (DOWN_MINUTES + 1) * 60_000);
  const [metrics, traffic] = await Promise.all([
    prisma.hostingMetricSample.findMany({ where: { serverId: server.id, organizationId: server.organizationId, at: { gte: from } }, select: { at: true, apps: true }, orderBy: { at: "asc" } }),
    prisma.hostingSlotSample.findMany({ where: { serverId: server.id, organizationId: server.organizationId, slot: { in: due.map((t) => t.slot) }, at: { gte: from } }, select: { slot: true, at: true, requests: true, p95Ms: true }, orderBy: { at: "asc" } }),
  ]);
  for (const t of due) {
    const setting = autoscaleOf(t.autoscale)!;
    // One entry per minute the server reported its metrics, oldest first; the minute under way is left out.
    const byMinute = new Map<number, AutoscaleMinute>();
    for (const m of metrics) {
      const key = minuteKey(m.at);
      if (key >= minuteKey(now)) continue;
      const app = (Array.isArray(m.apps) ? (m.apps as Array<{ slot?: unknown; cpuPercent?: unknown; memoryMb?: unknown }>) : []).find((a) => a.slot === t.slot);
      byMinute.set(key, { cpuPercent: typeof app?.cpuPercent === "number" ? app.cpuPercent : null, memoryMb: typeof app?.memoryMb === "number" ? app.memoryMb : null, requests: null, p95Ms: null });
    }
    for (const s of traffic) {
      if (s.slot !== t.slot) continue;
      const m = byMinute.get(minuteKey(s.at));
      if (m) { m.requests = (m.requests ?? 0) + s.requests; m.p95Ms = s.p95Ms ?? m.p95Ms; }
    }
    // Minutes the server didn't report break the run: only consecutive minutes up to the last one count.
    const keys = [...byMinute.keys()].sort((a, b) => a - b);
    const run: AutoscaleMinute[] = [];
    for (let k = keys.length - 1; k >= 0 && (k === keys.length - 1 || keys[k] === keys[k + 1] - 1); k--) run.unshift(byMinute.get(keys[k])!);
    if (keys.length && keys[keys.length - 1] < minuteKey(now) - 2) run.length = 0; // stale numbers never decide
    const decision = autoscaleDecision({ setting, copies: t.instances, cpuLimit: t.cpuLimit, memoryLimitMb: t.memoryLimitMb, minutes: run, lastScaledAt: t.autoscaledAt, now, busy: ctx.busySlots.has(t.slot) });
    if (!decision || decision.instances === t.instances) continue;
    const done = await prisma.hostingTarget.updateMany({ where: { id: t.id, organizationId: server.organizationId, instances: t.instances }, data: { instances: decision.instances, autoscaledAt: now } }).catch(() => ({ count: 0 }));
    if (done.count !== 1) continue;
    changed.set(t.id, decision.instances);
    const env = await prisma.environment.findFirst({ where: { id: t.environmentId, organizationId: server.organizationId }, select: { name: true } }).catch(() => null);
    await appendAuditEvent(prisma as unknown as AuditEventRepo, {
      organizationId: server.organizationId, kind: "hosting.autoscaled", subjectKind: "hosting_app", subjectId: t.appId ?? t.id, actorUserId: null,
      summary: `Autoscaling ${decision.instances > t.instances ? "added" : "removed"} ${Math.abs(decision.instances - t.instances) === 1 ? "a copy" : "copies"} in ${env?.name ?? "an environment"}: ${t.instances} → ${decision.instances} (${decision.reason})`,
      detailJson: { targetId: t.id, from: t.instances, to: decision.instances, reason: decision.reason },
    }).catch(() => undefined);
  }
  return changed;
}
