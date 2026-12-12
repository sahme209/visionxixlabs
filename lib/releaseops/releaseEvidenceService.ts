import "server-only";

/**
 * Gathers a release evidence pack for one repository commit in a workspace (IO boundary). Shared by the
 * cockpit download and the desktop app. Read-only; the caller audits the export.
 */
import { prisma } from "@/lib/db";
import { approvalsOf } from "./deployApprovals";
import { buildReleaseEvidencePack, evidenceBody, packGuardRecord, type ReleaseEvidencePack } from "./releaseEvidencePack";
import { signEvidenceDigest, type EvidenceSignature } from "./evidencePackSigning";
import { MAX_PICTURES_IN_ZIP, evidencePackZip, verificationSteps, type PackAttachment } from "./evidencePackFiles";
import { listPreviewVisitsForCommit, readPreviewScreenshot } from "@/lib/preview/previewStore";
import { listReachForEvidence } from "@/lib/reach/reachStore";
import { readReleaseServices } from "./releaseServicesRead";
import { readWatchVerification } from "./watchVerificationRead";
import { slotsForEvidence } from "@/lib/deployCalendar/calendarStore";
import { slotEvidence } from "@/lib/deployCalendar/slotEvidence";

export const EVIDENCE_REPO = /^[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}$/;
export const EVIDENCE_SHA = /^[0-9a-fA-F]{40}$/;

export interface AssembledEvidence { pack: ReleaseEvidencePack; digest: string; signature: EvidenceSignature | null; json: string; fileBase: string }

export async function assembleReleaseEvidence(organizationId: string, repositoryFullName: string, commit: string, now = new Date()): Promise<AssembledEvidence> {
  const commitSha = commit.toLowerCase();
  const executions = await prisma.deploymentExecution.findMany({
    where: { organizationId, repositoryFullName, sourceCommitSha: { in: [commitSha, commit] } },
    orderBy: { createdAt: "asc" }, take: 500,
    select: { id: true, environmentId: true, sourceRef: true, triggeredByUserId: true, source: true, status: true, conclusion: true, rollbackStatus: true, branchPolicyId: true, pullRequestUrl: true, workflowUrl: true, configDigest: true, createdAt: true, completedAt: true, changeTicket: true, artifactDigest: true, rollbackOfExecutionId: true },
  });
  const approvalRows = await prisma.deployApprovalRequest.findMany({
    where: { organizationId, repositoryFullName, commitSha: { in: [commitSha, commit] } }, orderBy: { createdAt: "asc" }, take: 500,
    select: { id: true, environmentId: true, requestedBy: true, reason: true, requiredApprovals: true, approvals: true, status: true, decidedNote: true, createdAt: true, usedAt: true, usedByExecutionId: true, approverGroupId: true },
  });
  // What the production guard decided for this commit (guard.release_checked, and the guard's refusals). Not caught:
  // an unreadable list would otherwise read as "no guard check recorded" inside the signed pack.
  const guardRows = await prisma.auditEvent.findMany({
    where: { organizationId, subjectKind: "environment", kind: { in: ["guard.release_checked", "release.gate_refused"] }, detailJson: { path: ["commitSha"], equals: commitSha } },
    orderBy: { createdAt: "asc" }, take: 200, select: { kind: true, subjectId: true, actorUserId: true, createdAt: true, detailJson: true },
  });
  // People and groups by name, so an auditor doesn't need V19 to read the pack.
  const groupIds = [...new Set(approvalRows.map((a) => a.approverGroupId).filter((g): g is string => !!g))];
  const groups = groupIds.length ? await prisma.approverGroup.findMany({ where: { organizationId, id: { in: groupIds } }, select: { id: true, name: true } }) : [];
  const personIds = [...new Set([...approvalRows.flatMap((a) => [a.requestedBy, ...approvalsOf(a.approvals).map((x) => x.userId)]), ...guardRows.flatMap((g) => (g.actorUserId ? [g.actorUserId] : []))])];
  const persons = personIds.length ? await prisma.user.findMany({ where: { id: { in: personIds } }, select: { id: true, email: true } }) : [];
  const emailOf = (id: string) => persons.find((p) => p.id === id)?.email ?? null;
  const ticketKeys = [...new Set(executions.map((e) => e.changeTicket).filter((t): t is string => !!t))];
  const ticketRows = ticketKeys.length ? await prisma.changeTicketRecord.findMany({ where: { organizationId, ticketKey: { in: ticketKeys } }, orderBy: { createdAt: "asc" }, take: 500, select: { provider: true, ticketKey: true, state: true, environmentSlug: true, commitSha: true, approvedBy: true, ticketUrl: true, windowStart: true, windowEnd: true, createdAt: true, sourceUpdatedAt: true, recordedByApiKeyId: true } }) : [];
  const keyIds = [...new Set(ticketRows.map((t) => t.recordedByApiKeyId).filter((k): k is string => !!k))];
  const keys = keyIds.length ? await prisma.apiKey.findMany({ where: { organizationId, id: { in: keyIds } }, select: { id: true, name: true, prefix: true, createdBy: true } }) : [];
  const envIds = [...new Set([...executions.map((e) => e.environmentId), ...approvalRows.map((a) => a.environmentId), ...guardRows.map((g) => g.subjectId)])];
  const [environments, results, events, latestSeal] = await Promise.all([
    envIds.length ? prisma.environment.findMany({ where: { organizationId, id: { in: envIds } }, select: { id: true, name: true, tier: true } }) : Promise.resolve([]),
    prisma.deploymentCheckResult.findMany({ where: { organizationId, releaseRef: { in: [commitSha, commit] } }, orderBy: { reportedAt: "asc" }, take: 1000, select: { checkKey: true, checkVersion: true, stage: true, status: true, environmentSlug: true, runUrl: true, reportedAt: true, artifactDigest: true, statusReason: true } }),
    executions.length ? prisma.auditEvent.findMany({ where: { organizationId, subjectId: { in: executions.map((e) => e.id) } }, orderBy: { createdAt: "asc" }, take: 1000, select: { kind: true, subjectId: true, outcome: true, summary: true, actorUserId: true, createdAt: true } }) : Promise.resolve([]),
    prisma.auditSeal.findFirst({ where: { organizationId }, orderBy: { sequence: "desc" }, select: { sequence: true, sealHash: true, toCreatedAt: true, signature: true, signatureKeyId: true } }).catch(() => null),
  ]);
  const envById = new Map(environments.map((e) => [e.id, e]));
  // V19's own services' environments may be ones no deployment row named (a Watch service elsewhere), so names fall back to the id.
  const [previewVisits, reach, v19Services, watchVerification] = await Promise.all([
    listPreviewVisitsForCommit(organizationId, repositoryFullName, [...new Set([commitSha, commit])]).catch(() => []),
    listReachForEvidence(organizationId, approvalRows.map((a) => a.id)).catch(() => []),
    readReleaseServices(organizationId, repositoryFullName, [...new Set([commitSha, commit])], executions, (id) => envById.get(id)?.name ?? (id || "an environment"), (id) => emailOf(id) ?? id),
    readWatchVerification(organizationId, [...new Set([commitSha, commit])], executions, (id) => envById.get(id)?.name ?? (id || "an environment")),
  ]);
  // Planned vs what happened. Not caught: an unreadable calendar would otherwise read as "no slot" in the signed pack.
  const sent = executions.map((e) => e.createdAt.getTime());
  const calendar = executions.length ? await slotsForEvidence(organizationId, [...new Set(executions.map((e) => e.environmentId))], new Date(Math.min(...sent)), new Date(Math.max(...sent))) : null;
  const deploySlots = calendar ? slotEvidence({
    deployments: executions.map((e) => ({ id: e.id, environmentId: e.environmentId, environment: envById.get(e.environmentId)?.name ?? e.environmentId, createdAt: e.createdAt.toISOString(), status: e.status, conclusion: e.conclusion, repositoryFullName, rollbackOf: e.rollbackOfExecutionId })),
    slots: calendar.slots, slotRequiredEnvironmentIds: calendar.slotRequired, now,
  }) : undefined;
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
      ...(e.rollbackOfExecutionId ? { rollbackOf: e.rollbackOfExecutionId } : {}),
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
    reach,
    productionGuard: guardRows.flatMap((g) => {
      const record = packGuardRecord({ kind: g.kind, at: g.createdAt.toISOString(), detail: g.detailJson, environment: envById.get(g.subjectId)?.name ?? g.subjectId, by: g.actorUserId ? emailOf(g.actorUserId) ?? g.actorUserId : null }, { repositoryFullName, commitSha });
      return record ? [record] : [];
    }),
    v19Services,
    watchVerification,
    ...(deploySlots ? { deploySlots } : {}),
    previewVisits: previewVisits.map((v) => ({
      id: v.id, actor: v.actor, by: v.byEmail ?? v.byName, host: v.host, approvalId: v.approvalId, startedAt: v.startedAt, endedAt: v.endedAt, seconds: v.seconds,
      liveCommitSha: v.liveCommitSha, buildMatch: v.match, buildChanged: v.buildChanged, pages: v.pages, refused: v.refused, answeredStatus: v.probe ? v.probe.status : null,
      pictures: v.screenshots.map((p) => ({ file: previewPictureFile(v.id, p.position), path: p.path, takenAt: p.takenAt, sha256: p.sha256, bytes: p.bytes, width: p.width, height: p.height })),
      ...(v.note ? { note: v.note } : {}),
      ...(v.size === "phone" ? { size: "phone" as const } : {}),
    })),
  });
  const signature = await signEvidenceDigest({ organizationId, repositoryFullName, commitSha, digest, now }).catch(() => null);
  // A missing signature is stated in `verification` (outside the digest), never added to the signed gaps.
  const json = evidenceBody(pack, digest, { signature, verification: verificationSteps(signature) });
  return { pack, digest, signature, json, fileBase: `v19-evidence-${repositoryFullName.replace("/", "-")}-${commitSha.slice(0, 12)}` };
}

/** The name a preview picture has inside the zip. */
export function previewPictureFile(visitId: string, position: number): string {
  return `previews/${visitId.replace(/[^A-Za-z0-9_-]/g, "")}-${position}.jpg`;
}

export async function releaseEvidenceZip(e: AssembledEvidence): Promise<Buffer> {
  const attachments: PackAttachment[] = [];
  for (const visit of e.pack.previewVisits) {
    for (const picture of visit.pictures) {
      if (attachments.length >= MAX_PICTURES_IN_ZIP) break;
      const position = Number(/-(\d)\.jpg$/.exec(picture.file)?.[1] ?? 0);
      const stored = await readPreviewScreenshot(e.pack.subject.organizationId, visit.id, position);
      // The stored bytes go in as they are; the offline verifier compares them with the SHA-256 in the pack.
      if (stored) attachments.push({ name: picture.file, data: stored.data });
    }
  }
  return evidencePackZip(e.pack, e.digest, e.signature, attachments);
}
