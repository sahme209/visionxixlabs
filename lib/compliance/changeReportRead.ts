import "server-only";
import { prisma } from "@/lib/db";
import { buildChangeReport, type ChangeReport } from "./changeReport";

export const CHANGE_REPORT_ROW_LIMIT = 20_000;

/** Loads one workspace's deployments, bypass records and check results for the period and builds the report. */
/** environmentSlugs limits the report to those environments (for example PCI scope only). */
export async function readChangeReport(organizationId: string, from: Date, to: Date, environmentSlugs: readonly string[] = []): Promise<ChangeReport> {
  const scoped = environmentSlugs.length ? (await prisma.environment.findMany({ where: { organizationId, slug: { in: [...environmentSlugs] } }, select: { id: true } })).map((e) => e.id) : null;
  const rows = await prisma.deploymentExecution.findMany({
    where: { organizationId, createdAt: { gte: from, lte: to }, ...(scoped ? { environmentId: { in: scoped } } : {}) }, orderBy: { createdAt: "asc" }, take: CHANGE_REPORT_ROW_LIMIT + 1,
    select: { id: true, repositoryFullName: true, environmentId: true, sourceRef: true, sourceCommitSha: true, triggeredByUserId: true, source: true, status: true, conclusion: true, rollbackStatus: true, branchPolicyId: true, pullRequestUrl: true, createdAt: true, completedAt: true, changeTicket: true },
  });
  const executions = rows.slice(0, CHANGE_REPORT_ROW_LIMIT);
  const envIds = [...new Set(executions.map((e) => e.environmentId))];
  const commits = [...new Set(executions.map((e) => e.sourceCommitSha).filter((c): c is string => Boolean(c)))];
  const [environments, bypasses, blocking, results] = await Promise.all([
    envIds.length ? prisma.environment.findMany({ where: { organizationId, id: { in: envIds } }, select: { id: true, name: true, tier: true } }) : Promise.resolve([]),
    prisma.auditEvent.findMany({ where: { organizationId, kind: "release.production_bypass_authorized", createdAt: { gte: new Date(from.getTime() - 3_600_000), lte: to } }, take: 5000, select: { subjectId: true, summary: true, actorUserId: true, createdAt: true } }),
    prisma.deploymentCheck.findMany({ where: { organizationId, enabled: true, mode: "blocking" }, take: 200, select: { key: true } }),
    commits.length ? prisma.deploymentCheckResult.findMany({ where: { organizationId, releaseRef: { in: commits.slice(0, 5000) } }, take: 50_000, select: { releaseRef: true, checkKey: true, status: true, reportedAt: true } }) : Promise.resolve([]),
  ]);
  // The second person who agreed to each bypass (two-person bypass), matched by the agreement's request id.
  const agreements = bypasses.length ? await prisma.auditEvent.findMany({ where: { organizationId, kind: "release.production_bypass_agreed", createdAt: { gte: new Date(from.getTime() - 7_200_000), lte: to } }, take: 5000, select: { actorUserId: true, detailJson: true } }) : [];
  const agreedBy = (summary: string) => {
    if (/only owner or admin/.test(summary)) return "(sole owner or admin)";
    const a = agreements.find((x) => { const id = (x.detailJson as { requestId?: unknown } | null)?.requestId; return typeof id === "string" && summary.includes(id); });
    return a?.actorUserId ?? "";
  };
  // Who approved each deployment in V19: the approval request used by that deployment.
  const ids = executions.map((e) => e.id);
  const approvalRows = ids.length ? await prisma.deployApprovalRequest.findMany({ where: { organizationId, usedByExecutionId: { in: ids } }, take: CHANGE_REPORT_ROW_LIMIT, select: { usedByExecutionId: true, approvals: true } }) : [];
  const approvedBy = new Map(approvalRows.map((a) => [a.usedByExecutionId as string, (Array.isArray(a.approvals) ? a.approvals : []).map((x) => { const r = x as { email?: unknown; userId?: unknown; byAgent?: unknown }; const who = typeof r.email === "string" ? r.email : typeof r.userId === "string" ? r.userId : ""; return who && r.byAgent === true ? `V19-Agent-for:${who}` : who; }).filter(Boolean)]));
  const userIds = [...new Set([...executions.map((e) => e.triggeredByUserId), ...bypasses.map((b) => b.actorUserId).filter((x): x is string => Boolean(x)), ...agreements.map((a) => a.actorUserId).filter((x): x is string => Boolean(x))])];
  const users = userIds.length ? await prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, email: true } }) : [];
  const who = new Map(users.map((u) => [u.id, u.email ?? u.id]));
  const env = new Map(environments.map((e) => [e.id, e]));
  return buildChangeReport({
    organizationId, from, to, generatedAt: new Date(), truncated: rows.length > CHANGE_REPORT_ROW_LIMIT,
    executions: executions.map((e) => ({ id: e.id, repository: e.repositoryFullName, environment: env.get(e.environmentId)?.name ?? e.environmentId, environmentId: e.environmentId, tier: env.get(e.environmentId)?.tier ?? null, sourceRef: e.sourceRef, commit: e.sourceCommitSha, triggeredBy: who.get(e.triggeredByUserId) ?? e.triggeredByUserId, source: e.source, status: e.status, conclusion: e.conclusion, rollbackStatus: e.rollbackStatus, branchPolicyId: e.branchPolicyId, pullRequestUrl: e.pullRequestUrl, createdAt: e.createdAt, completedAt: e.completedAt, changeTicket: e.changeTicket, approvedBy: approvedBy.get(e.id) ?? [] })),
    bypasses: bypasses.map((b) => { const agreed = agreedBy(b.summary ?? ""); return { environmentId: b.subjectId ?? "", createdAt: b.createdAt, summary: b.summary ?? "", actor: b.actorUserId ? who.get(b.actorUserId) ?? b.actorUserId : "", agreedBy: agreed.startsWith("(") ? agreed : agreed ? who.get(agreed) ?? agreed : "" }; }),
    checkResults: results.filter((r) => r.releaseRef).map((r) => ({ commit: r.releaseRef as string, checkKey: r.checkKey, status: r.status, reportedAt: r.reportedAt })),
    blockingChecks: blocking.map((b) => b.key),
  });
}
