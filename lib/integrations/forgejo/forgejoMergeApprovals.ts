import "server-only";

import { prisma } from "@/lib/db";
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";
import { matchesPattern } from "@/lib/releaseops/branchValidationEvaluator";
import { approvalsOf, approverGroupFor, requiredApprovalsFor } from "@/lib/releaseops/deployApprovals";
import { readGroupMembers, readMembership } from "@/lib/releaseops/approverGroupStore";
import { approvalsStillValid, eligibleApprovers } from "@/lib/releaseops/approverGroups";
import { loadForgejoCredential } from "./forgejoConnection";
import { commitRulesFromTags } from "./commitRules";
import { trialRulesFromTags } from "./ruleTrials";
import { createForgejoMergeCheckClient, type ForgejoOpenPullRequest, type PullForApproval } from "./forgejoMergeCheckClient";

/**
 * Approving a V19 Code pull request from inside V19.
 *
 * Someone asks in V19; people who may approve deploys to the environments the
 * target branch feeds (the environment's approver group, or owners and admins)
 * approve in V19, the same way they approve a deploy, with a written reason.
 * The approval covers one exact head commit: a new push needs a new approval.
 * The merge check then counts it like an approval left on the server.
 *
 * Stored as a DeployApprovalRequest with kind "merge" and a `forgejo:` subject,
 * so it can never be used as a deploy approval (those queries ask for kind "deploy").
 */

export const MERGE_APPROVAL_KIND = "merge" as const;
export const MERGE_APPROVAL_VALID_DAYS = 7;

export function mergeApprovalSubject(owner: string, name: string): string {
  return `forgejo:${owner}/${name}`;
}

export type RequestMergeApprovalResult =
  | { ok: true; requests: Array<{ id: string; environment: string; status: string; created: boolean }> }
  | { ok: false; error: "forgejo_not_connected" | "repository_not_registered" | "pull_request_not_found" | "pull_request_closed" | "no_rule_applies" | "forgejo_auth_failed" | "forgejo_api_failed" };

export async function requestForgejoMergeApproval(input: {
  organizationId: string;
  userId: string;
  repository: string;
  number: number;
  fetchImpl?: typeof fetch;
}): Promise<RequestMergeApprovalResult> {
  const credential = await loadForgejoCredential(input.organizationId);
  if (!credential) return { ok: false, error: "forgejo_not_connected" };
  const [owner, name, extra] = input.repository.split("/");
  if (!owner || !name || extra !== undefined) return { ok: false, error: "repository_not_registered" };
  const registered = (await prisma.repository.findMany({
    where: { organizationId: input.organizationId, provider: "forgejo", remoteOwner: owner, remoteName: name },
    select: { id: true, remoteUrl: true },
    take: 5,
  })).find((repository) => { try { return new URL(repository.remoteUrl).origin === credential.baseUrl; } catch { return false; } });
  if (!registered) return { ok: false, error: "repository_not_registered" };

  let pull: ForgejoOpenPullRequest | null;
  try {
    pull = await createForgejoMergeCheckClient(credential, { owner, name }, input.fetchImpl ? { fetchImpl: input.fetchImpl } : {}).getPullRequest(input.number);
  } catch (error) {
    return { ok: false, error: error instanceof Error && error.message === "forgejo_auth_failed" ? "forgejo_auth_failed" : "forgejo_api_failed" };
  }
  if (!pull) return { ok: false, error: "pull_request_not_found" };
  if (!pull.open) return { ok: false, error: "pull_request_closed" };

  const policies = await prisma.branchEnvironmentPolicy.findMany({
    where: { organizationId: input.organizationId, repositoryId: registered.id, enabled: true },
    select: { branchPattern: true, environmentId: true, environment: { select: { name: true, tags: true } } },
  });
  const environments = new Map<string, string>();
  const approvalCount = new Map<string, number>();
  for (const policy of policies) {
    if (!matchesPattern(pull.targetBranch, policy.branchPattern)) continue;
    environments.set(policy.environmentId, policy.environment.name);
    const tags = policy.environment.tags ?? [];
    // An approval count on trial isn't enforced, so the request asks for the usual number.
    approvalCount.set(policy.environmentId, trialRulesFromTags(tags).includes("approvals") ? 1 : commitRulesFromTags(tags).approvals);
  }
  if (environments.size === 0) return { ok: false, error: "no_rule_applies" };

  const subject = mergeApprovalSubject(owner, name);
  const now = new Date();
  const requests: Array<{ id: string; environment: string; status: string; created: boolean }> = [];
  for (const [environmentId, environmentName] of environments) {
    const existing = await prisma.deployApprovalRequest.findFirst({
      where: { organizationId: input.organizationId, environmentId, repositoryFullName: subject, commitSha: pull.headSha, kind: MERGE_APPROVAL_KIND, status: { in: ["pending", "approved"] }, expiresAt: { gt: now } },
      select: { id: true, status: true },
    });
    if (existing) { requests.push({ id: existing.id, environment: environmentName, status: existing.status, created: false }); continue; }
    // A merge always needs at least one other person, even where deploys to the environment need none,
    // and at least as many as the environment's merge approval count (`merge:approvals:<n>`).
    const requiredApprovals = Math.max(1, approvalCount.get(environmentId) ?? 1, await requiredApprovalsFor(input.organizationId, environmentId));
    const created = await prisma.deployApprovalRequest.create({
      data: {
        organizationId: input.organizationId,
        environmentId,
        repositoryFullName: subject,
        commitSha: pull.headSha,
        reason: `Merge ${owner}/${name}#${pull.number} into ${pull.targetBranch}: ${pull.title}`.slice(0, 2000),
        requestedBy: input.userId,
        requiredApprovals,
        approverGroupId: await approverGroupFor(input.organizationId, environmentId),
        kind: MERGE_APPROVAL_KIND,
        expiresAt: new Date(now.getTime() + MERGE_APPROVAL_VALID_DAYS * 86_400_000),
      },
      select: { id: true, status: true },
    });
    requests.push({ id: created.id, environment: environmentName, status: created.status, created: true });
    await appendAuditEvent(prisma as unknown as AuditEventRepo, {
      organizationId: input.organizationId,
      kind: "forgejo.merge_approval_requested",
      subjectKind: "environment",
      subjectId: environmentId,
      summary: `Asked for approval to merge ${owner}/${name}#${pull.number} (${pull.headSha.slice(0, 12)}) into ${pull.targetBranch}, which feeds ${environmentName}`,
      actorUserId: input.userId,
      detailJson: { requestId: created.id, number: pull.number, headSha: pull.headSha, targetBranch: pull.targetBranch },
    }).catch(() => undefined);
  }
  return { ok: true, requests };
}

/**
 * Names of the environments whose merge approval, given in V19, covers this
 * pull request's head commit. Like a deploy approval, it must meet the
 * environment's current rule: enough approvals (at least one), from people
 * who may approve now (the current approver group, or owners and admins),
 * still in the workspace. An approval whose approver has the pull request
 * author's email, or the email on any of its commits, doesn't count: nobody
 * approves a change they wrote or committed part of.
 */
export async function v19ApprovedEnvironmentsFor(
  organizationId: string,
  owner: string,
  name: string,
  pull: Pick<PullForApproval, "headSha" | "authorEmail" | "contributorEmails">,
  now: Date = new Date(),
): Promise<string[]> {
  return v19ApprovedEnvironmentsForSubject(organizationId, mergeApprovalSubject(owner, name), pull, now);
}

/** The same, for any merge-approval subject (`forgejo:owner/name` or `github:owner/name`). */
export async function v19ApprovedEnvironmentsForSubject(
  organizationId: string,
  subject: string,
  pull: Pick<PullForApproval, "headSha" | "authorEmail" | "contributorEmails">,
  now: Date = new Date(),
): Promise<string[]> {
  const rows = await prisma.deployApprovalRequest.findMany({
    where: { organizationId, repositoryFullName: subject, commitSha: pull.headSha, kind: MERGE_APPROVAL_KIND, status: "approved", expiresAt: { gt: now } },
    orderBy: { createdAt: "desc" },
    select: { environmentId: true, requestedBy: true, approvals: true, approverGroupId: true },
    take: 50,
  });
  if (rows.length === 0) return [];
  // V19 Code pull requests also need the environment's merge approval count (`merge:approvals:<n>`).
  const mergeCounts = new Map<string, number>();
  if (subject.startsWith("forgejo:")) {
    const envs = await prisma.environment.findMany({ where: { organizationId, id: { in: [...new Set(rows.map((row) => row.environmentId))] } }, select: { id: true, tags: true } });
    // A count on trial isn't enforced, so it doesn't hold back an approval given in V19.
    for (const env of envs) if (env.id) mergeCounts.set(env.id, trialRulesFromTags(env.tags ?? []).includes("approvals") ? 1 : commitRulesFromTags(env.tags ?? []).approvals);
  }
  const writers = new Set([pull.authorEmail, ...(pull.contributorEmails ?? [])].map((email) => email.trim().toLowerCase()).filter(Boolean));
  const membership = await readMembership(organizationId);
  const approvedIds = new Set<string>();
  for (const row of rows) {
    if (approvedIds.has(row.environmentId)) continue;
    const groupId = await approverGroupFor(organizationId, row.environmentId);
    if ((row.approverGroupId ?? null) !== groupId) continue;
    const required = Math.max(1, mergeCounts.get(row.environmentId) ?? 1, await requiredApprovalsFor(organizationId, row.environmentId));
    const approvals = approvalsOf(row.approvals) as Array<{ userId: string; email?: string }>;
    if (approvals.length < required) continue;
    if (approvals.some((approval) => approval.userId === row.requestedBy)) continue;
    if (approvals.some((approval) => writers.has((approval.email ?? "").trim().toLowerCase()))) continue;
    const eligible = eligibleApprovers({ groupMembers: await readGroupMembers(organizationId, groupId), ownersAndAdmins: membership.ownersAndAdmins, acceptedMembers: membership.accepted, requestedBy: row.requestedBy });
    if (!approvalsStillValid(approvals.map((approval) => approval.userId), eligible)) continue;
    approvedIds.add(row.environmentId);
  }
  if (approvedIds.size === 0) return [];
  const environments = await prisma.environment.findMany({ where: { organizationId, id: { in: [...approvedIds] } }, select: { name: true } });
  return environments.map((environment) => environment.name);
}
