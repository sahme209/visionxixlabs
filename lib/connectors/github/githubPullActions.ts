import "server-only";

import { prisma } from "@/lib/db";
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";
import { matchesPattern } from "@/lib/releaseops/branchValidationEvaluator";
import { approverGroupFor, requiredApprovalsFor } from "@/lib/releaseops/deployApprovals";
import { assertNoGovernanceEnrollmentForMutation, type GovernanceEnrollmentMetadataRepo } from "@/lib/governance/intelligence/enrollmentMetadata";
import { requirementsFor, type Requirement } from "@/lib/integrations/forgejo/mergeRequirements";
import { MERGE_APPROVAL_KIND, MERGE_APPROVAL_VALID_DAYS } from "@/lib/integrations/forgejo/forgejoMergeApprovals";
import type { MergeCheckVerdict } from "@/lib/integrations/forgejo/mergeCheck";
import { mergePullRequest } from "./githubWriteClient";
import { resolveTenantScopedToken } from "./resolveTenantScopedToken";
import { createGithubMergeCheckClient } from "./githubMergeCheckClient";
import { checkGithubPullRequest, githubMergeSubject, type GithubMergeCheckError } from "./githubMergeCheckRun";

/**
 * A GitHub pull request, worked entirely from V19: read it (diff, commits, checks, reviews and
 * V19's rules), ask for approval, and merge it. GitHub stores the code; V19 is where the change is
 * reviewed, approved and merged, under the same rules that gate its deploys.
 */

export const GITHUB_MERGE_STYLES = ["squash", "merge", "rebase"] as const;
export type GithubMergeStyle = (typeof GITHUB_MERGE_STYLES)[number];

type ReadError = GithubMergeCheckError | "repository_not_registered" | "pull_request_not_found";

export interface GithubPullDetail {
  repository: string;
  number: number;
  title: string;
  body: string;
  author: string;
  htmlUrl: string;
  open: boolean;
  merged: boolean;
  draft: boolean;
  fork: boolean;
  headRef: string;
  headSha: string;
  targetBranch: string;
  labels: string[];
  verdict: MergeCheckVerdict;
  requirements: Requirement[];
  statusPosted: "posted" | "unchanged" | "not_posted";
  checks: Array<{ name: string; state: string; description: string }>;
  reviews: Array<{ reviewer: string; state: string; onLatestCommit: boolean }>;
  commits: Array<{ sha: string; message: string; author: string; date: string | null }>;
  files: Array<{ path: string; status: string; additions: number; deletions: number; patch: string | null; previousPath: string | null }>;
  filesComplete: boolean;
  approvals: Array<{ id: string; environment: string; status: string; approvals: number; required: number; requestedByYou: boolean; youDecided: boolean; /** Members of the approver group that must decide, or null when owners and admins decide. */ groupMemberIds: string[] | null }>;
}

export async function readGithubPullForV19(input: { organizationId: string; owner: string; name: string; number: number; actorUserId?: string | null }): Promise<{ ok: true; data: GithubPullDetail } | { ok: false; error: ReadError }> {
  const checked = await checkGithubPullRequest({ ...input });
  if (!checked.ok) return checked;
  const { pull, rules, verdict, statuses, posted } = checked.check;
  const token = await resolveTenantScopedToken(input.organizationId, { owner: input.owner, repo: input.name }).catch(() => null);
  if (!token?.ok) return { ok: false, error: "github_not_connected" };
  try {
    const client = createGithubMergeCheckClient(token.token, { owner: input.owner, name: input.name });
    const [files, commits, reviews] = await Promise.all([client.listFilesWithPatch(pull.number), client.listCommits(pull.number), client.listReviews(pull.number)]);
    const approvalRows = await prisma.deployApprovalRequest.findMany({
      where: { organizationId: input.organizationId, repositoryFullName: githubMergeSubject(input.owner, input.name), commitSha: pull.headSha, kind: MERGE_APPROVAL_KIND, expiresAt: { gt: new Date() } },
      orderBy: { createdAt: "desc" },
      select: { id: true, status: true, requiredApprovals: true, approvals: true, environmentId: true, requestedBy: true, approverGroupId: true },
      take: 20,
    });
    const groupIds = [...new Set(approvalRows.map((row) => row.approverGroupId).filter((id): id is string => Boolean(id)))];
    const groups = new Map((groupIds.length ? await prisma.approverGroup.findMany({ where: { organizationId: input.organizationId, id: { in: groupIds } }, select: { id: true, memberUserIds: true } }) : []).map((group) => [group.id, group.memberUserIds]));
    const environmentNames = new Map((await prisma.environment.findMany({ where: { organizationId: input.organizationId, id: { in: [...new Set(approvalRows.map((row) => row.environmentId))] } }, select: { id: true, name: true } })).map((environment) => [environment.id, environment.name]));
    return {
      ok: true,
      data: {
        repository: `${input.owner}/${input.name}`,
        number: pull.number,
        title: pull.title,
        body: pull.body,
        author: pull.authorLogin,
        htmlUrl: pull.htmlUrl,
        open: pull.open,
        merged: pull.merged,
        draft: pull.draft,
        fork: pull.headRepository.toLowerCase() !== `${input.owner}/${input.name}`.toLowerCase(),
        headRef: pull.headRef,
        headSha: pull.headSha,
        targetBranch: pull.targetBranch,
        labels: pull.labels,
        verdict,
        requirements: requirementsFor({ rules, verdict, environments: verdict.environments }),
        statusPosted: posted,
        checks: statuses.map((status) => ({ name: status.context, state: status.state, description: status.description })),
        reviews: reviews.map((review) => ({ reviewer: review.reviewerLogin, state: review.state, onLatestCommit: review.commitId === pull.headSha && !review.dismissed })),
        commits,
        files: files.files,
        filesComplete: files.complete,
        approvals: approvalRows.map((row) => ({ id: row.id, environment: environmentNames.get(row.environmentId) ?? "an environment", status: row.status, approvals: Array.isArray(row.approvals) ? row.approvals.length : 0, required: row.requiredApprovals, requestedByYou: Boolean(input.actorUserId) && row.requestedBy === input.actorUserId, youDecided: Array.isArray(row.approvals) && (row.approvals as Array<{ userId?: string }>).some((a) => a?.userId === input.actorUserId), groupMemberIds: row.approverGroupId ? groups.get(row.approverGroupId) ?? [] : null })),
      },
    };
  } catch (error) {
    return { ok: false, error: error instanceof Error && error.message === "github_auth_failed" ? "github_auth_failed" : "github_api_failed" };
  }
}

export type RequestGithubMergeApprovalResult =
  | { ok: true; requests: Array<{ id: string; environment: string; status: string; created: boolean }> }
  | { ok: false; error: ReadError | "pull_request_closed" | "no_rule_applies" };

/**
 * Asks for approval to merge, one request per environment the target branch feeds. Approvers decide
 * it under Deployments → Approvals like a deploy; it covers this exact head commit only.
 */
export async function requestGithubMergeApproval(input: { organizationId: string; userId: string; owner: string; name: string; number: number }): Promise<RequestGithubMergeApprovalResult> {
  const repository = await prisma.repository.findFirst({ where: { organizationId: input.organizationId, provider: "github", remoteOwner: input.owner, remoteName: input.name }, select: { id: true } });
  if (!repository) return { ok: false, error: "repository_not_registered" };
  const token = await resolveTenantScopedToken(input.organizationId, { owner: input.owner, repo: input.name }).catch(() => null);
  if (!token?.ok) return { ok: false, error: "github_not_connected" };
  let pull;
  try {
    pull = await createGithubMergeCheckClient(token.token, { owner: input.owner, name: input.name }).getPullRequest(input.number);
  } catch (error) {
    return { ok: false, error: error instanceof Error && error.message === "github_auth_failed" ? "github_auth_failed" : "github_api_failed" };
  }
  if (!pull) return { ok: false, error: "pull_request_not_found" };
  if (!pull.open) return { ok: false, error: "pull_request_closed" };
  const policies = await prisma.branchEnvironmentPolicy.findMany({
    where: { organizationId: input.organizationId, repositoryId: repository.id, enabled: true },
    select: { branchPattern: true, environmentId: true, environment: { select: { name: true } } },
  });
  const environments = new Map<string, string>();
  for (const policy of policies) if (matchesPattern(pull.targetBranch, policy.branchPattern)) environments.set(policy.environmentId, policy.environment.name);
  if (environments.size === 0) return { ok: false, error: "no_rule_applies" };

  const subject = githubMergeSubject(input.owner, input.name);
  const now = new Date();
  const requests: Array<{ id: string; environment: string; status: string; created: boolean }> = [];
  for (const [environmentId, environmentName] of environments) {
    const existing = await prisma.deployApprovalRequest.findFirst({
      where: { organizationId: input.organizationId, environmentId, repositoryFullName: subject, commitSha: pull.headSha, kind: MERGE_APPROVAL_KIND, status: { in: ["pending", "approved"] }, expiresAt: { gt: now } },
      select: { id: true, status: true },
    });
    if (existing) { requests.push({ id: existing.id, environment: environmentName, status: existing.status, created: false }); continue; }
    // A merge always needs at least one other person, even where deploys to the environment need none.
    const requiredApprovals = Math.max(1, await requiredApprovalsFor(input.organizationId, environmentId));
    const created = await prisma.deployApprovalRequest.create({
      data: {
        organizationId: input.organizationId,
        environmentId,
        repositoryFullName: subject,
        commitSha: pull.headSha,
        reason: `Merge ${input.owner}/${input.name}#${pull.number} into ${pull.targetBranch}: ${pull.title}`.slice(0, 2000),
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
      kind: "github.merge_approval_requested",
      subjectKind: "environment",
      subjectId: environmentId,
      summary: `Asked for approval to merge ${input.owner}/${input.name}#${pull.number} (${pull.headSha.slice(0, 12)}) into ${pull.targetBranch}, which feeds ${environmentName}`,
      actorUserId: input.userId,
      detailJson: { requestId: created.id, number: pull.number, headSha: pull.headSha, targetBranch: pull.targetBranch },
    }).catch(() => undefined);
  }
  return { ok: true, requests };
}

export type MergeGithubPullError = ReadError | "pull_request_closed" | "pull_request_is_draft" | "head_changed" | "merge_check_not_passing" | "merge_refused" | "action_outcome_unknown" | "governance_enrolled";

/**
 * Merges from V19. The merge check runs again first and must pass on this exact head commit; GitHub
 * still applies the branch's protection and refuses if the head moved since the reviewer looked.
 */
export async function mergeGithubPullFromV19(input: { organizationId: string; userId: string; owner: string; name: string; number: number; style: GithubMergeStyle; headSha: string }): Promise<{ ok: true; mergeCommitSha: string; environments: string[] } | { ok: false; error: MergeGithubPullError; reasons?: string[]; detail?: string }> {
  const checked = await checkGithubPullRequest({ organizationId: input.organizationId, owner: input.owner, name: input.name, number: input.number, actorUserId: input.userId });
  if (!checked.ok) return checked;
  const { pull, verdict } = checked.check;
  if (!pull.open) return { ok: false, error: "pull_request_closed" };
  if (pull.draft) return { ok: false, error: "pull_request_is_draft" };
  if (pull.headSha !== input.headSha) return { ok: false, error: "head_changed" };
  if (verdict.state !== "success") return { ok: false, error: "merge_check_not_passing", reasons: verdict.reasons };
  const token = await resolveTenantScopedToken(input.organizationId, { owner: input.owner, repo: input.name }).catch(() => null);
  if (!token?.ok) return { ok: false, error: "github_not_connected" };
  const beforeWrite = () => assertNoGovernanceEnrollmentForMutation(prisma as unknown as GovernanceEnrollmentMetadataRepo, input.organizationId, AbortSignal.timeout(15_000));
  let merged;
  try {
    merged = await mergePullRequest({ owner: input.owner, repo: input.name, pullRequestNumber: pull.number, expectedHeadSha: pull.headSha, method: input.style, installationToken: token.token, beforeWrite });
  } catch {
    return { ok: false, error: "governance_enrolled" };
  }
  if (!merged.ok) {
    if (merged.error === "action_outcome_unknown") return { ok: false, error: "action_outcome_unknown" };
    // GitHub's own protection (a required review or check V19 doesn't know about, a conflict) said no.
    return { ok: false, error: merged.error.startsWith("github_409") ? "head_changed" : "merge_refused", detail: merged.error.slice(0, 300) };
  }
  const repository = await prisma.repository.findFirst({ where: { organizationId: input.organizationId, provider: "github", remoteOwner: input.owner, remoteName: input.name }, select: { id: true } }).catch(() => null);
  await appendAuditEvent(prisma as unknown as AuditEventRepo, {
    organizationId: input.organizationId,
    kind: "github.pull_merged",
    subjectKind: "repository",
    subjectId: repository?.id ?? `${input.owner}/${input.name}`,
    outcome: "ok",
    summary: `Merged ${input.owner}/${input.name}#${pull.number} into ${pull.targetBranch} from V19 (${input.style}) at ${pull.headSha.slice(0, 12)}`,
    actorUserId: input.userId,
    detailJson: { number: pull.number, headSha: pull.headSha, mergeCommitSha: merged.data.sha, targetBranch: pull.targetBranch, style: input.style, environments: verdict.environments, approvedIn: verdict.approvedIn ?? null },
  }).catch(() => undefined);
  return { ok: true, mergeCommitSha: merged.data.sha, environments: verdict.environments };
}

/** Open pull requests across the workspace's GitHub repositories, newest first. */
/** The pull request list's one line about who has seen the change running (see `lookSummary`). */
export interface PullLook { state: "seen" | "different" | "unsure" | "earlier" | "none"; line: string }

export async function listGithubPullsForV19(organizationId: string, options: { viewerId?: string | null } = {}): Promise<{ repositories: Array<{ repository: string; ok: boolean; error?: string; pulls: Array<{ number: number; title: string; author: string; targetBranch: string; headSha: string; draft: boolean; mergeCheck: string | null; tests: string | null; look: PullLook | null }> }> }> {
  const repositories = await prisma.repository.findMany({ where: { organizationId, provider: "github" }, orderBy: [{ remoteOwner: "asc" }, { remoteName: "asc" }], select: { remoteOwner: true, remoteName: true }, take: 25 });
  const out: Array<{ repository: string; ok: boolean; error?: string; pulls: Array<{ number: number; title: string; author: string; targetBranch: string; headSha: string; draft: boolean; mergeCheck: string | null; tests: string | null; look: PullLook | null }> }> = [];
  for (const { remoteOwner: owner, remoteName: name } of repositories) {
    const repository = `${owner}/${name}`;
    const token = await resolveTenantScopedToken(organizationId, { owner, repo: name }).catch(() => null);
    if (!token?.ok) { out.push({ repository, ok: false, error: "github_not_connected", pulls: [] }); continue; }
    try {
      const client = createGithubMergeCheckClient(token.token, { owner, name });
      const pulls = await client.listOpenPullRequests();
      const withStatus = await Promise.all(pulls.slice(0, 20).map(async (pull) => {
        const statuses = await client.readStatuses(pull.headSha).catch(() => []);
        const mine = statuses.find((status) => status.context === "v19/merge-check");
        return { number: pull.number, title: pull.title, author: pull.authorLogin, targetBranch: pull.targetBranch, headSha: pull.headSha, draft: pull.draft, mergeCheck: mine?.state ?? null, tests: null as string | null, look: null as PullLook | null };
      }));
      out.push({ repository, ok: true, pulls: withStatus });
    } catch (error) {
      out.push({ repository, ok: false, error: error instanceof Error && error.message === "github_auth_failed" ? "github_auth_failed" : "github_api_failed", pulls: [] });
    }
  }
  // V19 Runner's test state for each head commit, in one read (null when the runner didn't test it).
  const shas = out.flatMap((repo) => repo.pulls.map((pull) => pull.headSha));
  if (shas.length) {
    const jobs = await prisma.ciJob.findMany({ where: { organizationId, commitSha: { in: shas } }, orderBy: { createdAt: "asc" }, select: { owner: true, name: true, commitSha: true, status: true } }).catch(() => []);
    const byKey = new Map(jobs.map((job) => [`${job.owner}/${job.name}@${job.commitSha}`.toLowerCase(), job.status]));
    for (const repo of out) for (const pull of repo.pulls) pull.tests = byKey.get(`${repo.repository}@${pull.headSha}`.toLowerCase()) ?? null;
  }
  // Who has seen each change running (preview window), as the one line the pull request page leads with. Only where
  // someone looked: the list never says "nobody has seen this" (that stays on the page, beside the button to look).
  const open = out.flatMap((repo) => repo.pulls.map((pull) => ({ repository: repo.repository, number: pull.number, headSha: pull.headSha || null })));
  if (open.length) {
    try {
      const [{ listPreviewVisitsForPulls }, { lookSummary }] = await Promise.all([import("@/lib/preview/previewStore"), import("@/lib/preview/previewKernel")]);
      const looks = await listPreviewVisitsForPulls(organizationId, open, options.viewerId ?? null);
      for (const repo of out) for (const pull of repo.pulls) {
        const visits = looks.get(`${repo.repository.toLowerCase()}#${pull.number}`);
        if (!visits?.length) continue;
        const summary = lookSummary(visits, pull.headSha || null);
        pull.look = { state: summary.state, line: summary.short };
      }
    } catch { /* best-effort: the list still shows without looks */ }
  }
  return { repositories: out };
}
