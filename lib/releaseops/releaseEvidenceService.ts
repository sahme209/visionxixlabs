import "server-only";

/**
 * Gathers a release evidence pack for one repository commit in a workspace (IO boundary). Shared by the
 * cockpit download and the desktop app. Read-only; the caller audits the export.
 */
import { prisma } from "@/lib/db";
import { approvalsOf } from "./deployApprovals";
import { buildReleaseEvidencePack, evidenceBody, type ReleaseEvidencePack } from "./releaseEvidencePack";
import { signEvidenceDigest, type EvidenceSignature } from "./evidencePackSigning";
import { evidencePackZip, verificationSteps } from "./evidencePackFiles";

export const EVIDENCE_REPO = /^[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}$/;
export const EVIDENCE_SHA = /^[0-9a-fA-F]{40}$/;

export interface AssembledEvidence { pack: ReleaseEvidencePack; digest: string; signature: EvidenceSignature | null; json: string; fileBase: string }

export async function assembleReleaseEvidence(organizationId: string, repositoryFullName: string, commit: string, now = new Date()): Promise<AssembledEvidence> {
  const commitSha = commit.toLowerCase();
  const executions = await prisma.deploymentExecution.findMany({
    where: { organizationId, repositoryFullName, sourceCommitSha: { in: [commitSha, commit] } },
    orderBy: { createdAt: "asc" }, take: 500,
    select: { id: true, environmentId: true, sourceRef: true, triggeredByUserId: true, source: true, status: true, conclusion: true, rollbackStatus: true, branchPolicyId: true, pullRequestUrl: true, workflowUrl: true, configDigest: true, createdAt: true, completedAt: true, changeTicket: true, artifactDigest: true },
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
  const [environments, results, events, latestSeal] = await Promise.all([
    envIds.length ? prisma.environment.findMany({ where: { organizationId, id: { in: envIds } }, select: { id: true, name: true, tier: true } }) : Promise.resolve([]),
    prisma.deploymentCheckResult.findMany({ where: { organizationId, releaseRef: { in: [commitSha, commit] } }, orderBy: { reportedAt: "asc" }, take: 1000, select: { checkKey: true, checkVersion: true, stage: true, status: true, environmentSlug: true, runUrl: true, reportedAt: true, artifactDigest: true, statusReason: true } }),
    executions.length ? prisma.auditEvent.findMany({ where: { organizationId, subjectId: { in: executions.map((e) => e.id) } }, orderBy: { createdAt: "asc" }, take: 1000, select: { kind: true, subjectId: true, outcome: true, summary: true, actorUserId: true, createdAt: true } }) : Promise.resolve([]),
    prisma.auditSeal.findFirst({ where: { organizationId }, orderBy: { sequence: "desc" }, select: { sequence: true, sealHash: true, toCreatedAt: true, signature: true, signatureKeyId: true } }).catch(() => null),
  ]);
  const envById = new Map(environments.map((e) => [e.id, e]));
  const { digest, pack } = buildReleaseEvidencePack({
    organizationId, repositoryFullName, commitSha, generatedAt: now.toISOString(),
    auditIntegrity: {
      latestSeal: latestSeal ? { sequence: latestSeal.sequence, sealHash: latestSeal.sealHash, sealedThrough: latestSeal.toCreatedAt.toISOString(), signed: Boolean(latestSeal.signature), signatureKeyId: latestSeal.signatureKeyId ?? null } : null,
      eventsCoveredBySeal: latestSeal ? events.filter((e) => e.createdAt.getTime() <= latestSeal.toCreatedAt.getTime()).length : 0,
      eventsNotYetSealed: latestSeal ? events.filter((e) => e.createdAt.getTime() > latestSeal.toCreatedAt.getTime()).length : events.length,
    },
    deployments: executions.map((e) => ({
      id: e.id, environment: envById.get(e.environmentId)?.name ?? e.environmentId, environmentTier: envById.get(e.environmentId)?.tier ?? null,
      sourceRef: e.sourceRef, triggeredByUserId: e.triggeredByUserId, source: e.source, status: e.status, conclusion: e.conclusion, rollbackStatus: e.rollbackStatus,
      branchPolicyId: e.branchPolicyId, pullRequestUrl: e.pullRequestUrl, workflowUrl: e.workflowUrl, configDigest: e.configDigest, changeTicket: e.changeTicket ?? null,
      createdAt: e.createdAt.toISOString(), completedAt: e.completedAt ? e.completedAt.toISOString() : null, artifactDigest: e.artifactDigest ?? null,
    })),
    checkResults: results.map((r) => ({ checkKey: r.checkKey, checkVersion: r.checkVersion, stage: r.stage, status: r.status, environment: r.environmentSlug, runUrl: r.runUrl, reportedAt: r.reportedAt.toISOString(), artifactDigest: r.artifactDigest ?? null, statusReason: r.statusReason ?? null })),
    changeTickets: ticketRows.map((t) => ({ provider: t.provider, ticketKey: t.ticketKey, state: t.state, environment: t.environmentSlug, commitSha: t.commitSha, approvedBy: t.approvedBy, ticketUrl: t.ticketUrl, windowStart: t.windowStart?.toISOString() ?? null, windowEnd: t.windowEnd?.toISOString() ?? null, recordedAt: t.createdAt.toISOString(), sourceUpdatedAt: t.sourceUpdatedAt?.toISOString() ?? null, recordedByApiKey: (() => { const k = keys.find((x) => x.id === t.recordedByApiKeyId); return k ? `${k.name} (${k.prefix}…, created by ${emailOf(k.createdBy) ?? k.createdBy})` : t.recordedByApiKeyId; })() })),
    approvals: approvalRows.map((a) => ({
      id: a.id, environment: envById.get(a.environmentId)?.name ?? a.environmentId, requestedBy: a.requestedBy, requestedByEmail: emailOf(a.requestedBy), reason: a.reason,
      approvers: a.approverGroupId ? groups.find((g) => g.id === a.approverGroupId)?.name ?? "Approver group (deleted)" : "Owners and admins",
      requiredApprovals: a.requiredApprovals, approvals: approvalsOf(a.approvals).map((x) => ({ ...x, email: emailOf(x.userId) })), status: a.status, decidedNote: a.decidedNote ?? null,
      createdAt: a.createdAt.toISOString(), usedAt: a.usedAt ? a.usedAt.toISOString() : null, usedByExecutionId: a.usedByExecutionId ?? null,
    })),
    auditEvents: events.map((e) => ({ kind: e.kind, subjectId: e.subjectId, outcome: e.outcome, summary: e.summary, actorUserId: e.actorUserId, createdAt: e.createdAt.toISOString() })),
  });
  const signature = await signEvidenceDigest({ organizationId, repositoryFullName, commitSha, digest, now }).catch(() => null);
  // A missing signature is stated in `verification` (outside the digest), never added to the signed gaps.
  const json = evidenceBody(pack, digest, { signature, verification: verificationSteps(signature) });
  return { pack, digest, signature, json, fileBase: `v19-evidence-${repositoryFullName.replace("/", "-")}-${commitSha.slice(0, 12)}` };
}

export async function releaseEvidenceZip(e: AssembledEvidence): Promise<Buffer> {
  return evidencePackZip(e.pack, e.digest, e.signature);
}
