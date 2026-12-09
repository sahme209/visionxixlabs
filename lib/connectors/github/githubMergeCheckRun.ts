import "server-only";

import { prisma } from "@/lib/db";
import { loadAppEnv } from "@/lib/config/env";
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";
import { evaluatePull, runMergeChecks, type MergeCheckOutcome, type PullForApproval } from "@/lib/integrations/forgejo/forgejoMergeCheckClient";
import { loadMergeRules } from "@/lib/integrations/forgejo/forgejoMergeCheckRun";
import { v19ApprovedEnvironmentsForSubject } from "@/lib/integrations/forgejo/forgejoMergeApprovals";
import { MERGE_CHECK_CONTEXT, type MergeCheckRule, type MergeCheckVerdict } from "@/lib/integrations/forgejo/mergeCheck";
import { resolveTenantScopedToken } from "./resolveTenantScopedToken";
import { purgeInstallationTokenCache } from "./githubAppAuth";
import { createGithubMergeCheckClient, type GithubPullRequest } from "./githubMergeCheckClient";
import { mergeCheckTarget } from "./githubMergeCheckWebhook";
import { ensureGithubMergeApprovalRequests } from "./githubMergeApprovalRequests";
import { githubPullReviewPath } from "@/lib/releaseops/approvalQueueKernel";

/**
 * Runs the V19 merge check on GitHub-hosted repositories: every open pull request into a branch
 * a deploy rule covers gets the commit status `v19/merge-check`, decided by the same rules that
 * gate deploys. Called by the 5-minute cron, by the GitHub webhook when a pull request, review or
 * check changes, and after an approval is given in V19, so the status follows within seconds.
 */

export type GithubMergeCheckError = "github_not_connected" | "github_auth_failed" | "github_status_write_denied" | "github_api_failed";
const KNOWN = new Set<GithubMergeCheckError>(["github_auth_failed", "github_status_write_denied", "github_api_failed"]);

export type GithubRepositoryMergeCheckResult =
  | { repository: string; ok: true; outcomes: MergeCheckOutcome[] }
  | { repository: string; ok: false; error: GithubMergeCheckError };

/** The merge-approval subject for a GitHub repository (DeployApprovalRequest kind "merge"). */
export function githubMergeSubject(owner: string, name: string): string {
  return `github:${owner}/${name}`;
}

/** Where V19 shows a GitHub pull request: the status links reviewers straight to it. */
export function githubPullPath(owner: string, name: string, number: number): string {
  return githubPullReviewPath(owner, name, number);
}

function errorCode(error: unknown): GithubMergeCheckError {
  return error instanceof Error && KNOWN.has(error.message as GithubMergeCheckError) ? error.message as GithubMergeCheckError : "github_api_failed";
}

const approvedIn = (organizationId: string, owner: string, name: string) =>
  (pull: PullForApproval) => v19ApprovedEnvironmentsForSubject(organizationId, githubMergeSubject(owner, name), pull).catch(() => []);

async function audit(organizationId: string, repositoryId: string, name: string, outcome: { number: number; headSha: string; verdict: MergeCheckVerdict }, actorUserId: string | null) {
  await appendAuditEvent(prisma as unknown as AuditEventRepo, {
    organizationId,
    kind: "github.merge_check.posted",
    subjectKind: "repository",
    subjectId: repositoryId,
    outcome: outcome.verdict.state === "success" ? "ok" : "blocked",
    summary: `V19 merge check on ${name}#${outcome.number}: ${outcome.verdict.state} (${outcome.verdict.description})`,
    actorUserId,
    detailJson: { number: outcome.number, headSha: outcome.headSha, state: outcome.verdict.state, reasons: outcome.verdict.reasons, environments: outcome.verdict.environments, approvedIn: outcome.verdict.approvedIn ?? null, filesWaitingForOwners: outcome.verdict.filesWaitingForOwners ?? [], ignoredApprovals: outcome.verdict.ignoredApprovals ?? [] },
  }).catch(() => undefined);
}


/**
 * A token minted before the App was granted Commit statuses keeps its old permissions until it expires (up to an
 * hour, and the cache keeps it almost as long). When GitHub refuses a status write, drop this workspace's cached
 * tokens and mint a fresh one, once, so a newly accepted permission works on the next run instead of an hour later.
 */
async function freshToken(organizationId: string, owner: string, name: string): Promise<string | null> {
  const installations = await prisma.gitHubInstallation.findMany({ where: { organizationId, status: "active" }, select: { githubInstallationId: true }, take: 5 }).catch(() => [] as Array<{ githubInstallationId: string }>);
  for (const { githubInstallationId } of installations) {
    const id = Number(githubInstallationId);
    if (Number.isSafeInteger(id) && id > 0) purgeInstallationTokenCache(id);
  }
  const token = await resolveTenantScopedToken(organizationId, { owner, repo: name }).catch(() => null);
  return token?.ok ? token.token : null;
}

/** Puts a pull request waiting only for approval in the approvers' queue. Best-effort: never blocks the check. */
async function askForApproval(organizationId: string, repositoryId: string, owner: string, name: string, pull: { number: number; title: string; authorLogin: string; headSha: string; targetBranch: string; open: boolean; draft?: boolean } | undefined, verdict: MergeCheckVerdict) {
  if (!pull) return;
  await ensureGithubMergeApprovalRequests({ organizationId, repositoryId, owner, name, subject: githubMergeSubject(owner, name), pull, verdict }).catch(() => undefined);
}

async function registered(organizationId: string, owner: string, name: string) {
  return prisma.repository.findFirst({ where: { organizationId, provider: "github", remoteOwner: owner, remoteName: name }, select: { id: true, remoteOwner: true, remoteName: true } });
}

/** Every registered GitHub repository with at least one enabled deploy rule (up to 25). */
export async function runGithubMergeChecksForOrganization(organizationId: string, opts: { actorUserId?: string; signal?: AbortSignal; fetchImpl?: typeof fetch } = {}): Promise<GithubRepositoryMergeCheckResult[]> {
  const repositories = await prisma.repository.findMany({
    where: { organizationId, provider: "github", branchEnvironmentPolicies: { some: { enabled: true } } },
    orderBy: [{ remoteOwner: "asc" }, { remoteName: "asc" }],
    select: { id: true, remoteOwner: true, remoteName: true },
    take: 25,
  });
  const appUrl = loadAppEnv().appUrl;
  const results: GithubRepositoryMergeCheckResult[] = [];
  for (const repository of repositories) {
    const { remoteOwner: owner, remoteName: name } = repository;
    const full = `${owner}/${name}`;
    const token = await resolveTenantScopedToken(organizationId, { owner, repo: name }).catch(() => null);
    if (!token?.ok) { results.push({ repository: full, ok: false, error: "github_not_connected" }); continue; }
    try {
      const rules = await loadMergeRules(organizationId, repository.id, "github");
      const run = (installationToken: string) => runMergeChecks(createGithubMergeCheckClient(installationToken, { owner, name }, opts), rules, (pull) => new URL(githubPullPath(owner, name, pull.number), appUrl).toString(), { v19ApprovedEnvironments: approvedIn(organizationId, owner, name) });
      let outcomes: MergeCheckOutcome[];
      try {
        outcomes = await run(token.token);
      } catch (error) {
        if (errorCode(error) !== "github_status_write_denied") throw error;
        const fresh = await freshToken(organizationId, owner, name);
        if (!fresh) throw error;
        outcomes = await run(fresh);
      }
      results.push({ repository: full, ok: true, outcomes });
      for (const outcome of outcomes.filter((item) => item.result === "posted")) await audit(organizationId, repository.id, full, outcome, opts.actorUserId ?? null);
      for (const outcome of outcomes) await askForApproval(organizationId, repository.id, owner, name, outcome.pull, outcome.verdict);
    } catch (error) {
      results.push({ repository: full, ok: false, error: errorCode(error) });
    }
  }
  // Merge approval requests whose pull request was merged, closed or pushed past close themselves.
  await import("@/lib/releaseops/approvalQueue").then((q) => q.reconcileGithubMergeApprovals(organizationId, { actorUserId: opts.actorUserId ?? null })).catch(() => undefined);
  return results;
}

export interface GithubPullCheck {
  pull: GithubPullRequest;
  rules: MergeCheckRule[];
  verdict: MergeCheckVerdict;
  statuses: Array<{ context: string; state: string; description: string }>;
  contributorEmails: string[];
  /** posted = V19 wrote the status now; unchanged = the same verdict was already there; not_posted = the App can't write statuses yet. */
  posted: "posted" | "unchanged" | "not_posted";
}

/**
 * Checks one pull request now and posts the status when it changed. Null when the repository
 * isn't registered with V19 or the pull request doesn't exist.
 */
export async function checkGithubPullRequest(input: { organizationId: string; owner: string; name: string; number: number; actorUserId?: string | null; post?: boolean; fetchImpl?: typeof fetch }): Promise<{ ok: true; check: GithubPullCheck } | { ok: false; error: GithubMergeCheckError | "repository_not_registered" | "pull_request_not_found" }> {
  const repository = await registered(input.organizationId, input.owner, input.name);
  if (!repository) return { ok: false, error: "repository_not_registered" };
  const token = await resolveTenantScopedToken(input.organizationId, { owner: input.owner, repo: input.name }).catch(() => null);
  if (!token?.ok) return { ok: false, error: "github_not_connected" };
  try {
    const client = createGithubMergeCheckClient(token.token, { owner: input.owner, name: input.name }, input.fetchImpl ? { fetchImpl: input.fetchImpl } : {});
    const pull = await client.getPullRequest(input.number);
    if (!pull) return { ok: false, error: "pull_request_not_found" };
    const rules = await loadMergeRules(input.organizationId, repository.id, "github");
    const { verdict, statuses, contributors } = await evaluatePull(client, pull, rules, { v19ApprovedEnvironments: approvedIn(input.organizationId, input.owner, input.name) });
    let posted: GithubPullCheck["posted"] = "unchanged";
    const current = statuses.find((status) => status.context === MERGE_CHECK_CONTEXT);
    const covered = verdict.environments.length > 0;
    if (pull.open && covered && input.post !== false && !(current && current.state === verdict.state && current.description === verdict.description)) {
      const target = new URL(githubPullPath(input.owner, input.name, pull.number), loadAppEnv().appUrl).toString();
      try {
        try {
          await client.postStatus(pull.headSha, verdict, target);
        } catch (error) {
          if (errorCode(error) !== "github_status_write_denied") throw error;
          const fresh = await freshToken(input.organizationId, input.owner, input.name);
          if (!fresh) throw error;
          await createGithubMergeCheckClient(fresh, { owner: input.owner, name: input.name }, input.fetchImpl ? { fetchImpl: input.fetchImpl } : {}).postStatus(pull.headSha, verdict, target);
        }
        posted = "posted";
        await audit(input.organizationId, repository.id, `${input.owner}/${input.name}`, { number: pull.number, headSha: pull.headSha, verdict }, input.actorUserId ?? null);
      } catch (error) {
        if (errorCode(error) !== "github_status_write_denied") throw error;
        posted = "not_posted";
      }
    }
    if (input.post !== false) await askForApproval(input.organizationId, repository.id, input.owner, input.name, pull, verdict);
    return { ok: true, check: { pull, rules, verdict, statuses, contributorEmails: [...(contributors?.emails ?? [])], posted } };
  } catch (error) {
    return { ok: false, error: errorCode(error) };
  }
}

/**
 * GitHub webhook: re-check the pull requests a delivery changed, in every workspace that registered
 * the repository with a deploy rule. Best-effort: the 5-minute run catches anything missed here.
 */
export async function handleGithubMergeCheckDelivery(eventKind: string, payload: unknown): Promise<void> {
  const target = mergeCheckTarget(eventKind, payload);
  if (!target) return;
  const workspaces = await prisma.repository.findMany({
    where: { provider: "github", remoteOwner: target.owner, remoteName: target.name, branchEnvironmentPolicies: { some: { enabled: true } } },
    select: { organizationId: true },
    take: 20,
  });
  for (const { organizationId } of workspaces) {
    let numbers = target.numbers;
    if (!numbers.length && target.commitSha) {
      const token = await resolveTenantScopedToken(organizationId, { owner: target.owner, repo: target.name }).catch(() => null);
      if (!token?.ok) continue;
      numbers = await createGithubMergeCheckClient(token.token, { owner: target.owner, name: target.name }).pullNumbersForCommit(target.commitSha).catch(() => []);
    }
    for (const number of numbers.slice(0, 10)) {
      await checkGithubPullRequest({ organizationId, owner: target.owner, name: target.name, number }).catch(() => undefined);
    }
  }
}

/** After a merge approval is decided in V19: re-check the open pull requests whose head is that commit. */
export async function recheckGithubCommit(organizationId: string, subject: string, commitSha: string): Promise<void> {
  const match = /^github:([A-Za-z0-9_.-]{1,100})\/([A-Za-z0-9_.-]{1,100})$/.exec(subject);
  if (!match || !/^[a-f0-9]{40}$/.test(commitSha)) return;
  const [, owner, name] = match as unknown as [string, string, string];
  const token = await resolveTenantScopedToken(organizationId, { owner, repo: name }).catch(() => null);
  if (!token?.ok) return;
  const numbers = await createGithubMergeCheckClient(token.token, { owner, name }).pullNumbersForCommit(commitSha).catch(() => []);
  for (const number of numbers.slice(0, 5)) await checkGithubPullRequest({ organizationId, owner, name, number }).catch(() => undefined);
}
