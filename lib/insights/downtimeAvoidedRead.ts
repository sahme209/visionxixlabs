import "server-only";
import { prisma } from "@/lib/db";
import { computeDowntimeAvoided, medianHours, type DowntimeAvoided } from "./downtimeAvoided";

const LIMIT = 20_000;
const FAILED = new Set(["failure", "cancelled", "timed_out", "action_required", "startup_failure"]);
/** Fewer finished deployments than this and the failure rate isn't treated as measured. */
const MIN_DEPLOYMENTS = 10;
const DAY = 86_400_000;

export type DowntimeReadResult =
  | { ok: true; report: DowntimeAvoided & { from: string; to: string; truncated: boolean } }
  | { ok: false; error: "outage_hours_required" | "change_failure_rate_required"; message: string };

/**
 * Loads the period's stopped and halted governed changes and refused deployments, plus the workspace's
 * measured recovery time (median over 180 days of incidents) and change failure rate (90 days of
 * deployments). A figure the buyer supplies replaces the measured one.
 */
export async function readDowntimeAvoided(organizationId: string, input: { from: Date; to: Date; costPerHour: number; outageHours?: number; changeFailureRate?: number }): Promise<DowntimeReadResult> {
  const { from, to } = input;
  let outageHours = input.outageHours ?? null;
  let outageHoursSource: "measured" | "supplied" = "supplied";
  if (outageHours === null) {
    const incidents = await prisma.deploymentIncident.findMany({ where: { organizationId, reportedAt: { gte: new Date(to.getTime() - 180 * DAY), lte: to } }, take: LIMIT, select: { reportedAt: true, mitigatedAt: true, resolvedAt: true } });
    outageHours = medianHours(incidents.map((i) => ((i.mitigatedAt ?? i.resolvedAt)?.getTime() ?? 0) - i.reportedAt.getTime()));
    outageHoursSource = "measured";
    if (outageHours === null) return { ok: false, error: "outage_hours_required", message: "No recovered incidents in the last 180 days to measure recovery time. Supply outageHours." };
  }
  let changeFailureRate = input.changeFailureRate ?? null;
  let changeFailureRateSource: "measured" | "supplied" = "supplied";
  if (changeFailureRate === null) {
    const finished = await prisma.deploymentExecution.findMany({ where: { organizationId, status: "completed", createdAt: { gte: new Date(to.getTime() - 90 * DAY), lte: to } }, take: LIMIT, select: { conclusion: true } });
    if (finished.length < MIN_DEPLOYMENTS) return { ok: false, error: "change_failure_rate_required", message: `Only ${finished.length} finished deployments in the last 90 days; at least ${MIN_DEPLOYMENTS} are needed to measure the change failure rate. Supply changeFailureRate.` };
    changeFailureRate = finished.filter((d) => d.conclusion && FAILED.has(d.conclusion)).length / finished.length;
    changeFailureRateSource = "measured";
  }

  const [blocked, halted, refusals] = await Promise.all([
    prisma.governedChange.findMany({ where: { organizationId, status: "blocked", createdAt: { gte: from, lte: to } }, orderBy: { createdAt: "asc" }, take: LIMIT + 1, select: { id: true, environmentId: true, target: true, contentHash: true, blockedReason: true, createdAt: true } }),
    prisma.governedChange.findMany({ where: { organizationId, status: "halted", createdAt: { gte: from, lte: to } }, orderBy: { createdAt: "asc" }, take: LIMIT + 1, select: { id: true, target: true, blastRadiusPercent: true } }),
    prisma.auditEvent.findMany({ where: { organizationId, kind: "release.gate_refused", createdAt: { gte: from, lte: to } }, take: LIMIT + 1, select: { detailJson: true } }),
  ]);
  // A blocked change whose exact content was applied later was delayed, not stopped.
  const targets = [...new Set(blocked.map((b) => b.target))];
  const applied = targets.length ? await prisma.governedChange.findMany({ where: { organizationId, status: { in: ["applied", "halted", "failed", "rolled_back"] }, target: { in: targets.slice(0, 1000) } }, take: LIMIT, select: { environmentId: true, target: true, contentHash: true, createdAt: true } }) : [];
  const shippedLater = (b: (typeof blocked)[number]) => applied.some((a) => a.environmentId === b.environmentId && a.target === b.target && a.contentHash === b.contentHash && a.createdAt > b.createdAt);
  const refusedDeployments: Record<string, number> = {};
  for (const r of refusals.slice(0, LIMIT)) {
    const reason = typeof (r.detailJson as { reason?: unknown } | null)?.reason === "string" ? (r.detailJson as { reason: string }).reason : "unknown";
    refusedDeployments[reason] = (refusedDeployments[reason] ?? 0) + 1;
  }
  const report = computeDowntimeAvoided({
    costPerHour: input.costPerHour, outageHours, outageHoursSource, changeFailureRate, changeFailureRateSource,
    stopped: blocked.slice(0, LIMIT).filter((b) => !shippedLater(b)).map((b) => ({ id: b.id, reason: b.blockedReason ?? "blocked", target: b.target })),
    contained: halted.slice(0, LIMIT).map((h) => ({ id: h.id, target: h.target, blastRadiusPercent: h.blastRadiusPercent })),
    refusedDeployments,
  });
  return { ok: true, report: { ...report, from: from.toISOString(), to: to.toISOString(), truncated: blocked.length > LIMIT || halted.length > LIMIT || refusals.length > LIMIT } };
}

/** Parses the money and override query parameters; null when invalid. */
export function parseDowntimeParams(params: URLSearchParams): { costPerHour: number; outageHours?: number; changeFailureRate?: number } | null {
  const num = (k: string) => { const v = params.get(k); return v === null || v === "" ? undefined : Number(v); };
  const costPerHour = num("costPerHour"), outageHours = num("outageHours"), changeFailureRate = num("changeFailureRate");
  if (costPerHour === undefined || !Number.isFinite(costPerHour) || costPerHour <= 0 || costPerHour > 1e9) return null;
  if (outageHours !== undefined && (!Number.isFinite(outageHours) || outageHours <= 0 || outageHours > 720)) return null;
  if (changeFailureRate !== undefined && (!Number.isFinite(changeFailureRate) || changeFailureRate < 0 || changeFailureRate > 1)) return null;
  return { costPerHour, ...(outageHours !== undefined ? { outageHours } : {}), ...(changeFailureRate !== undefined ? { changeFailureRate } : {}) };
}
