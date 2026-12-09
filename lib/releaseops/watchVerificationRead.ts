import "server-only";

/**
 * Reads V19 Watch's metric and log comparisons and actions for one commit's deployments and V19 Hosting canaries
 * (IO boundary for the release evidence pack). A failed read returns `readable: false`, which the pack states as a
 * gap, so an unreadable table never reads as "no comparisons" inside a signed pack.
 */
import { prisma } from "@/lib/db";
import { METRIC_VERDICTS, type MetricVerdict } from "@/lib/watch/metricVerification";
import { MAX_PACK_COMPARISONS, type PackMetricComparison, type PackWatchAction, type WatchVerification } from "./watchVerification";

const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null);
const window = (from: Date | null, to: Date | null) => (from && to ? { from: from.toISOString(), to: to.toISOString() } : null);
const verdictOf = (v: string): MetricVerdict => ((METRIC_VERDICTS as readonly string[]).includes(v) ? (v as MetricVerdict) : "unknown");

const BASE_SELECT = { serviceId: true, checkId: true, executionId: true, canaryRolloutId: true, at: true, verdict: true, current: true, baseline: true, changePercent: true, reason: true } as const;
const KEPT_SELECT = { checkName: true, provider: true, query: true, direction: true, currentFrom: true, currentTo: true, baselineFrom: true, baselineTo: true } as const;
const NOT_KEPT = { checkName: null, provider: null, query: null, direction: null, currentFrom: null, currentTo: null, baselineFrom: null, baselineTo: null };

/** Rows with what each compared; before the migration that keeps it, the rows alone (their windows read as not kept). */
async function readComparisonRows(organizationId: string, or: object[]) {
  const where = { organizationId, OR: or };
  try {
    return await prisma.watchMetricResult.findMany({ where, orderBy: { at: "desc" }, take: MAX_PACK_COMPARISONS, select: { ...BASE_SELECT, ...KEPT_SELECT } });
  } catch (err) {
    const code = (err as { code?: string } | null)?.code;
    if (code !== "P2022") throw err;
    const rows = await prisma.watchMetricResult.findMany({ where, orderBy: { at: "desc" }, take: MAX_PACK_COMPARISONS, select: BASE_SELECT });
    return rows.map((r) => ({ ...r, ...NOT_KEPT }));
  }
}

export async function readWatchVerification(
  organizationId: string,
  commits: readonly string[],
  executions: ReadonlyArray<{ id: string; environmentId: string }>,
  envName: (id: string) => string,
): Promise<WatchVerification> {
  try {
    const executionIds = executions.map((e) => e.id);
    const rollouts = await prisma.hostingRollout.findMany({ where: { organizationId, commitSha: { in: [...commits] } }, select: { id: true, environmentId: true }, take: 200 });
    if (!executionIds.length && !rollouts.length) return { comparisons: [], actions: [], readable: true };
    const or = [
      ...(executionIds.length ? [{ executionId: { in: executionIds } }] : []),
      ...(rollouts.length ? [{ canaryRolloutId: { in: rollouts.map((r) => r.id) } }] : []),
    ];
    const [rows, triggers] = await Promise.all([
      readComparisonRows(organizationId, or),
      executionIds.length ? prisma.watchTrigger.findMany({ where: { organizationId, executionId: { in: executionIds } }, orderBy: { createdAt: "asc" }, take: 200, select: { serviceId: true, executionId: true, action: true, outcome: true, detail: true, rollbackExecutionId: true, createdAt: true } }) : Promise.resolve([]),
    ]);
    const serviceIds = [...new Set([...rows.map((r) => r.serviceId), ...triggers.map((t) => t.serviceId)])];
    const checkIds = [...new Set(rows.filter((r) => !r.checkName).map((r) => r.checkId))];
    const [services, checks] = await Promise.all([
      serviceIds.length ? prisma.watchService.findMany({ where: { organizationId, id: { in: serviceIds } }, select: { id: true, name: true, environmentId: true } }) : Promise.resolve([]),
      // Older rows kept no check name; the check's current name stands in (or a placeholder once it is deleted).
      checkIds.length ? prisma.watchMetricCheck.findMany({ where: { organizationId, id: { in: checkIds } }, select: { id: true, name: true } }) : Promise.resolve([]),
    ]);
    const serviceById = new Map(services.map((s) => [s.id, s]));
    // Canaries and Watch services can sit in environments no deployment of this commit named.
    const otherEnvIds = [...new Set([...rollouts.map((r) => r.environmentId), ...services.map((s) => s.environmentId)].filter((id): id is string => !!id && !executions.some((e) => e.environmentId === id)))];
    const otherEnvs = otherEnvIds.length ? await prisma.environment.findMany({ where: { organizationId, id: { in: otherEnvIds } }, select: { id: true, name: true } }) : [];
    const nameOf = (id: string) => otherEnvs.find((e) => e.id === id)?.name ?? envName(id);
    const envOfExecution = new Map(executions.map((e) => [e.id, e.environmentId]));
    const envOfRollout = new Map(rollouts.map((r) => [r.id, r.environmentId]));
    const environmentOf = (serviceId: string, executionId: string | null, rolloutId: string | null) =>
      nameOf((executionId && envOfExecution.get(executionId)) || (rolloutId && envOfRollout.get(rolloutId)) || serviceById.get(serviceId)?.environmentId || "");
    const comparisons: PackMetricComparison[] = rows.map((r) => ({
      at: r.at.toISOString(), deployment: r.executionId, canaryRollout: r.canaryRolloutId, subject: r.canaryRolloutId ? "canary" : "release",
      environment: environmentOf(r.serviceId, r.executionId, r.canaryRolloutId), service: serviceById.get(r.serviceId)?.name ?? "(deleted Watch service)",
      check: r.checkName ?? checks.find((c) => c.id === r.checkId)?.name ?? "(deleted metric check)",
      provider: r.provider, query: r.query, direction: r.direction,
      currentWindow: window(r.currentFrom, r.currentTo), baselineWindow: window(r.baselineFrom, r.baselineTo),
      current: r.current, baseline: r.baseline, changePercent: r.changePercent, verdict: verdictOf(r.verdict), reason: r.reason,
    }));
    const actions: PackWatchAction[] = triggers.map((t) => ({
      at: iso(t.createdAt)!, deployment: t.executionId, environment: environmentOf(t.serviceId, t.executionId, null), service: serviceById.get(t.serviceId)?.name ?? "(deleted Watch service)",
      action: t.action === "rollback" ? "rollback" : "notify", outcome: t.outcome, rollbackDeployment: t.rollbackExecutionId ?? null, detail: t.detail ?? null,
    }));
    return { comparisons, actions, readable: true };
  } catch {
    return { comparisons: [], actions: [], readable: false };
  }
}
