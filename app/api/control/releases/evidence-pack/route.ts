import { randomUUID } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { currentContext } from "@/lib/auth/currentContext";
import { prisma } from "@/lib/db";
import { record as auditRecord } from "@/lib/audit/secureAudit";
import type { CorrelationId, OrganizationId, UserId } from "@/lib/domain/ids";
import { buildReleaseEvidencePack } from "@/lib/releaseops/releaseEvidencePack";
import { approvalsOf } from "@/lib/releaseops/deployApprovals";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const noStore = { "Cache-Control": "private, no-store" };
const fail = (error: string, status: number) => NextResponse.json({ ok: false, error }, { status, headers: noStore });
const REPO = /^[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}$/;
const SHA = /^[0-9a-fA-F]{40}$/;

/**
 * GET /api/control/releases/evidence-pack?repository=owner/name&commit=<40-hex>
 * Downloads the release evidence pack for one commit. Workspace members can export; the export itself is
 * audited (best-effort). Read-only: nothing is changed.
 */
export async function GET(request: NextRequest): Promise<NextResponse> {
  const c = await currentContext();
  if (!c.isAuthenticated || !c.organizationId || !c.userId || !c.roles.length) return fail("workspace_membership_required", 403);
  const organizationId = String(c.organizationId);
  const repositoryFullName = request.nextUrl.searchParams.get("repository")?.trim() ?? "";
  const commit = request.nextUrl.searchParams.get("commit")?.trim() ?? "";
  if (!REPO.test(repositoryFullName) || !SHA.test(commit)) return fail("repository_and_full_commit_required", 400);
  const commitSha = commit.toLowerCase();
  try {
    const executions = await prisma.deploymentExecution.findMany({
      where: { organizationId, repositoryFullName, sourceCommitSha: { in: [commitSha, commit] } },
      orderBy: { createdAt: "asc" }, take: 500,
      select: { id: true, environmentId: true, sourceRef: true, triggeredByUserId: true, source: true, status: true, conclusion: true, rollbackStatus: true, branchPolicyId: true, pullRequestUrl: true, workflowUrl: true, configDigest: true, createdAt: true, completedAt: true, changeTicket: true },
    });
    const approvalRows = await prisma.deployApprovalRequest.findMany({
      where: { organizationId, repositoryFullName, commitSha: { in: [commitSha, commit] } }, orderBy: { createdAt: "asc" }, take: 500,
      select: { id: true, environmentId: true, requestedBy: true, reason: true, requiredApprovals: true, approvals: true, status: true, decidedNote: true, createdAt: true, usedAt: true, usedByExecutionId: true, approverGroupId: true },
    });
    // People and groups by name, so an auditor doesn't need V19 to read the pack.
    const groupIds = [...new Set(approvalRows.map((a) => a.approverGroupId).filter((g): g is string => !!g))];
    const groups = groupIds.length ? await prisma.approverGroup.findMany({ where: { organizationId, id: { in: groupIds } }, select: { id: true, name: true } }) : [];
    const personIds = [...new Set(approvalRows.flatMap((a) => [a.requestedBy, ...approvalsOf(a.approvals).map((x) => x.userId)]))];
    const persons = personIds.length ? await prisma.user.findMany({ where: { id: { in: personIds } }, select: { id: true, email: true } }) : [];
    const emailOf = (id: string) => persons.find((p) => p.id === id)?.email ?? null;
    const ticketKeys = [...new Set(executions.map((e) => e.changeTicket).filter((t): t is string => !!t))];
    const ticketRows = ticketKeys.length ? await prisma.changeTicketRecord.findMany({ where: { organizationId, ticketKey: { in: ticketKeys } }, orderBy: { createdAt: "asc" }, take: 500, select: { provider: true, ticketKey: true, state: true, environmentSlug: true, commitSha: true, approvedBy: true, ticketUrl: true, windowStart: true, windowEnd: true, createdAt: true, sourceUpdatedAt: true, recordedByApiKeyId: true } }) : [];
    const keyIds = [...new Set(ticketRows.map((t) => t.recordedByApiKeyId).filter((k): k is string => !!k))];
    const keys = keyIds.length ? await prisma.apiKey.findMany({ where: { organizationId, id: { in: keyIds } }, select: { id: true, name: true, prefix: true, createdBy: true } }) : [];
    const envIds = [...new Set([...executions.map((e) => e.environmentId), ...approvalRows.map((a) => a.environmentId)])];
    const [environments, results, events] = await Promise.all([
      envIds.length ? prisma.environment.findMany({ where: { organizationId, id: { in: envIds } }, select: { id: true, name: true, tier: true } }) : Promise.resolve([]),
      prisma.deploymentCheckResult.findMany({ where: { organizationId, releaseRef: { in: [commitSha, commit] } }, orderBy: { reportedAt: "asc" }, take: 1000, select: { checkKey: true, checkVersion: true, stage: true, status: true, environmentSlug: true, runUrl: true, reportedAt: true } }),
      executions.length ? prisma.auditEvent.findMany({ where: { organizationId, subjectId: { in: executions.map((e) => e.id) } }, orderBy: { createdAt: "asc" }, take: 1000, select: { kind: true, subjectId: true, outcome: true, summary: true, actorUserId: true, createdAt: true } }) : Promise.resolve([]),
    ]);
    const envById = new Map(environments.map((e) => [e.id, e]));
    const { body, digest, pack } = buildReleaseEvidencePack({
      organizationId, repositoryFullName, commitSha, generatedAt: new Date().toISOString(),
      deployments: executions.map((e) => ({
        id: e.id, environment: envById.get(e.environmentId)?.name ?? e.environmentId, environmentTier: envById.get(e.environmentId)?.tier ?? null,
        sourceRef: e.sourceRef, triggeredByUserId: e.triggeredByUserId, source: e.source, status: e.status, conclusion: e.conclusion, rollbackStatus: e.rollbackStatus,
        branchPolicyId: e.branchPolicyId, pullRequestUrl: e.pullRequestUrl, workflowUrl: e.workflowUrl, configDigest: e.configDigest, changeTicket: e.changeTicket ?? null,
        createdAt: e.createdAt.toISOString(), completedAt: e.completedAt ? e.completedAt.toISOString() : null,
      })),
      checkResults: results.map((r) => ({ checkKey: r.checkKey, checkVersion: r.checkVersion, stage: r.stage, status: r.status, environment: r.environmentSlug, runUrl: r.runUrl, reportedAt: r.reportedAt.toISOString() })),
      changeTickets: ticketRows.map((t) => ({ provider: t.provider, ticketKey: t.ticketKey, state: t.state, environment: t.environmentSlug, commitSha: t.commitSha, approvedBy: t.approvedBy, ticketUrl: t.ticketUrl, windowStart: t.windowStart?.toISOString() ?? null, windowEnd: t.windowEnd?.toISOString() ?? null, recordedAt: t.createdAt.toISOString(), sourceUpdatedAt: t.sourceUpdatedAt?.toISOString() ?? null, recordedByApiKey: (() => { const k = keys.find((x) => x.id === t.recordedByApiKeyId); return k ? `${k.name} (${k.prefix}…, created by ${emailOf(k.createdBy) ?? k.createdBy})` : t.recordedByApiKeyId; })() })),
      approvals: approvalRows.map((a) => ({
        id: a.id, environment: envById.get(a.environmentId)?.name ?? a.environmentId, requestedBy: a.requestedBy, requestedByEmail: emailOf(a.requestedBy), reason: a.reason,
        approvers: a.approverGroupId ? groups.find((g) => g.id === a.approverGroupId)?.name ?? "Approver group (deleted)" : "Owners and admins",
        requiredApprovals: a.requiredApprovals, approvals: approvalsOf(a.approvals).map((x) => ({ ...x, email: emailOf(x.userId) })), status: a.status, decidedNote: a.decidedNote ?? null,
        createdAt: a.createdAt.toISOString(), usedAt: a.usedAt ? a.usedAt.toISOString() : null, usedByExecutionId: a.usedByExecutionId ?? null,
      })),
      auditEvents: events.map((e) => ({ kind: e.kind, subjectId: e.subjectId, outcome: e.outcome, summary: e.summary, actorUserId: e.actorUserId, createdAt: e.createdAt.toISOString() })),
    });
    try {
      await auditRecord({ organizationId: organizationId as OrganizationId, actorUserId: String(c.userId) as UserId, action: "audit.export", outcome: "success", entityRef: `release_evidence:${repositoryFullName}@${commitSha}`, correlationId: randomUUID() as CorrelationId, detail: { digest, deployments: pack.summary.deployments } });
    } catch { /* best-effort */ }
    const name = `v19-evidence-${repositoryFullName.replace("/", "-")}-${commitSha.slice(0, 12)}.json`;
    return new NextResponse(body, { status: 200, headers: { ...noStore, "Content-Type": "application/json; charset=utf-8", "Content-Disposition": `attachment; filename="${name}"`, "X-V19-Evidence-Digest": digest } });
  } catch {
    return fail("evidence_unavailable", 503);
  }
}
