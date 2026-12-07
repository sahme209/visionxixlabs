import "server-only";

import { prisma } from "@/lib/db";
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";
import { approverGroupFor, requiredApprovalsFor } from "@/lib/releaseops/deployApprovals";
import { MERGE_APPROVAL_KIND, MERGE_APPROVAL_VALID_DAYS } from "@/lib/integrations/forgejo/forgejoMergeApprovals";
import type { MergeCheckVerdict } from "@/lib/integrations/forgejo/mergeCheck";

/**
 * Asking for approval without anyone pressing a button: when the merge check finds a pull request
 * waiting only for someone's approval, V19 puts it in the approvers' queue (Deployments → Approvals)
 * on behalf of the pull request's author, the way GitHub asks code owners for a review.
 *
 * The request is made for `github:<author login>`, never a V19 person, so nobody is stopped from
 * approving it by having "asked"; the separation-of-duties checks (author and commit emails, the
 * environment's approver group) still decide whose approval counts. One request per environment and
 * head commit; a new push retires the older head's pending requests so the queue shows only what
 * can still be merged. A request someone dismissed isn't asked again for the same commit.
 */

export interface AutoRequestPull {
  number: number;
  title: string;
  authorLogin: string;
  headSha: string;
  targetBranch: string;
  open: boolean;
  draft?: boolean;
}

const SHA = /^[a-f0-9]{40}$/;
const LOGIN = /^[A-Za-z0-9-]{1,39}(\[bot\])?$/;

/** True when the only thing a pull request is waiting for is a person's approval. */
export function waitingOnlyForApproval(verdict: MergeCheckVerdict): boolean {
  return verdict.state === "pending"
    && verdict.environments.length > 0
    && verdict.reasons.length > 0
    && verdict.reasons.every((reason) => reason === "approval_missing" || reason === "tests_pending");
}

/** The prefix every merge request's reason starts with, so a newer head can find the older ones. */
export function mergeRequestReasonPrefix(owner: string, name: string, number: number): string {
  return `Merge ${owner}/${name}#${number} into `;
}

export async function ensureGithubMergeApprovalRequests(input: {
  organizationId: string;
  repositoryId: string;
  owner: string;
  name: string;
  subject: string;
  pull: AutoRequestPull;
  verdict: MergeCheckVerdict;
  now?: Date;
}): Promise<{ created: number; retired: number }> {
  const { organizationId, owner, name, subject, pull } = input;
  if (!pull.open || pull.draft || !SHA.test(pull.headSha) || !LOGIN.test(pull.authorLogin)) return { created: 0, retired: 0 };
  if (!waitingOnlyForApproval(input.verdict) || !input.verdict.reasons.includes("approval_missing")) return { created: 0, retired: 0 };
  const environments = await prisma.environment.findMany({
    where: { organizationId, name: { in: input.verdict.environments }, branchEnvironmentPolicies: { some: { repositoryId: input.repositoryId, enabled: true } } },
    select: { id: true, name: true },
    take: 10,
  });
  const now = input.now ?? new Date();
  const prefix = mergeRequestReasonPrefix(owner, name, pull.number);
  let created = 0;
  let retired = 0;
  for (const environment of environments) {
    // A newer push makes the older head's request pointless: it can never cover the commit that merges.
    const stale = await prisma.deployApprovalRequest.updateMany({
      where: { organizationId, environmentId: environment.id, repositoryFullName: subject, kind: MERGE_APPROVAL_KIND, status: "pending", reason: { startsWith: prefix }, commitSha: { not: pull.headSha } },
      data: { status: "expired" },
    });
    retired += stale.count;
    const existing = await prisma.deployApprovalRequest.findFirst({
      where: { organizationId, environmentId: environment.id, repositoryFullName: subject, commitSha: pull.headSha, kind: MERGE_APPROVAL_KIND, status: { in: ["pending", "approved"] }, expiresAt: { gt: now } },
      select: { id: true },
    });
    if (existing) continue;
    // Someone dismissed the request for this commit: don't ask again until a new push.
    const dismissed = await prisma.deployApprovalRequest.findFirst({ where: { organizationId, environmentId: environment.id, repositoryFullName: subject, commitSha: pull.headSha, kind: MERGE_APPROVAL_KIND, status: "dismissed" }, select: { id: true } });
    if (dismissed) continue;
    const requiredApprovals = Math.max(1, await requiredApprovalsFor(organizationId, environment.id));
    const row = await prisma.deployApprovalRequest.create({
      data: {
        organizationId,
        environmentId: environment.id,
        repositoryFullName: subject,
        commitSha: pull.headSha,
        reason: `${prefix}${pull.targetBranch}: ${pull.title}`.slice(0, 2000),
        requestedBy: `github:${pull.authorLogin}`,
        requiredApprovals,
        approverGroupId: await approverGroupFor(organizationId, environment.id),
        kind: MERGE_APPROVAL_KIND,
        expiresAt: new Date(now.getTime() + MERGE_APPROVAL_VALID_DAYS * 86_400_000),
      },
      select: { id: true },
    });
    created += 1;
    await appendAuditEvent(prisma as unknown as AuditEventRepo, {
      organizationId,
      kind: "github.merge_approval_requested",
      subjectKind: "environment",
      subjectId: environment.id,
      summary: `Asked for approval to merge ${owner}/${name}#${pull.number} (${pull.headSha.slice(0, 12)}) into ${pull.targetBranch}, which feeds ${environment.name}, on behalf of its author ${pull.authorLogin}`,
      actorUserId: null,
      detailJson: { requestId: row.id, number: pull.number, headSha: pull.headSha, targetBranch: pull.targetBranch, automatic: true, author: pull.authorLogin, retiredOlderHeads: stale.count },
    }).catch(() => undefined);
  }
  return { created, retired };
}
