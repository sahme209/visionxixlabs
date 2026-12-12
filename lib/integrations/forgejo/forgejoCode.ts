import "server-only";

import { prisma } from "@/lib/db";
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";
import { matchesPattern } from "@/lib/releaseops/branchValidationEvaluator";
import { approvalsOf } from "@/lib/releaseops/deployApprovals";
import { loadForgejoCredential } from "./forgejoConnection";
import type { ForgejoCredential } from "./forgejoServer";
import { forgejoErrorCode, type ForgejoApiError } from "./forgejoApi";
import { createForgejoCodeClient, type CodeBranch, type CodeComment, type CodeCommit, type CodeCompare, type CodeLineComment, type CodePull, type CodeRepository, type CodePullFile, type CodeReview, type CodeStatus, type ForgejoCodeClient, type MergeStyle, type CodeTag } from "./forgejoCodeClient";
import { allowSecretFinding, loadSecretEvidence } from "./secretEvidenceServer";
import type { SecretEvidence } from "./secretRule";
import { loadDependencyEvidence } from "./dependencyEvidenceServer";
import type { DependencyEvidence } from "./dependencyRule";
import { loadFreshnessEvidence } from "./upToDateEvidenceServer";
import type { FreshnessEvidence } from "./upToDateRule";
import { collectCodeOwners, createForgejoMergeCheckClient, evaluatePull, type ForgejoOpenPullRequest } from "./forgejoMergeCheckClient";
import { loadMergeRules } from "./forgejoMergeCheckRun";
import { MERGE_APPROVAL_KIND, mergeApprovalSubject, v19ApprovedEnvironmentsFor } from "./forgejoMergeApprovals";
import { markExceptionsUsed, v19ExceptionsFor } from "./forgejoMergeExceptions";
import { exceptionLine } from "./mergeExceptions";
import type { CodeOwnersEvidence, MergeCheckRule, MergeCheckVerdict } from "./mergeCheck";
import { addedLines, parseUnifiedDiff, type ParsedDiff } from "./unifiedDiff";
import { assessPullRisk, type PullRiskResult } from "./pullRisk";
import { mergePlanFor, type MergePlan } from "./mergeRequirements";
import type { DiffFile } from "./unifiedDiff";
import { buildStacks, OPEN_PULLS_LIMIT, restackPlan, restackSentence, type RestackOutcome, type PullStack, type RestackStep, type StackPull } from "./pullStacks";
import { historyRefusal, historyVerdict, restackStyle, withServerKey, type HistoryRefusal, type HistoryVerdict, type MergeStyleSettings } from "./historyRules";
import { trialLine } from "./ruleTrials";
import type { ConversationEvidence } from "./conversationRule";
import { groupLineThreads, type LineThread, type ThreadMark } from "./lineThreads";
import { loadConversationEvidence, readThreadMarks, THREAD_REOPENED_KIND, THREAD_RESOLVED_KIND } from "./conversationEvidenceServer";
import { loadDeploymentEvidence } from "./deployEvidenceServer";
import { applySuggestionToText, linesOf, MAX_RANGE_LINES, parseSuggestion, rangeMarker, suggestionTarget } from "./suggestions";

/**
 * Server side of the cockpit's V19 Code pages: which repositories the
 * workspace registered on its server, everything one pull request page
 * shows, and merging from V19.
 *
 * Merging goes through the same merge check the server enforces, computed
 * fresh, plus the server's own branch protection and an exact head commit:
 * if anyone pushes after V19 checked, the server refuses the merge.
 */

export interface RegisteredCodeRepository { id: string; owner: string; name: string; remoteUrl: string }

export async function loadCodeWorkspace(organizationId: string): Promise<{ credential: ForgejoCredential; repositories: RegisteredCodeRepository[] } | null> {
  const credential = await loadForgejoCredential(organizationId);
  if (!credential) return null;
  const rows = await prisma.repository.findMany({
    where: { organizationId, provider: "forgejo" },
    orderBy: [{ remoteOwner: "asc" }, { remoteName: "asc" }],
    select: { id: true, remoteOwner: true, remoteName: true, remoteUrl: true },
    take: 100,
  });
  const repositories = rows
    .filter((row) => { try { return new URL(row.remoteUrl).origin === credential.baseUrl; } catch { return false; } })
    .map((row) => ({ id: row.id, owner: row.remoteOwner, name: row.remoteName, remoteUrl: row.remoteUrl }));
  return { credential, repositories };
}

export async function openCodeRepository(organizationId: string, owner: string, name: string, fetchImpl?: typeof fetch) {
  const workspace = await loadCodeWorkspace(organizationId);
  if (!workspace) return { ok: false as const, error: "forgejo_not_connected" as const };
  const registered = workspace.repositories.find((repo) => repo.owner.toLowerCase() === owner.toLowerCase() && repo.name.toLowerCase() === name.toLowerCase());
  if (!registered) return { ok: false as const, error: "repository_not_registered" as const };
  const client = createForgejoCodeClient(workspace.credential, { owner: registered.owner, name: registered.name }, fetchImpl ? { fetchImpl } : {});
  return { ok: true as const, credential: workspace.credential, registered, client };
}

function toCheckPull(pull: CodePull): ForgejoOpenPullRequest {
  return {
    number: pull.number,
    title: pull.title,
    body: pull.body,
    htmlUrl: pull.htmlUrl,
    authorLogin: pull.authorLogin,
    authorEmail: pull.authorEmail,
    open: pull.state === "open",
    headSha: pull.headSha,
    headBranch: pull.headRef,
    targetBranch: pull.baseRef,
    labels: pull.labels.map((label) => label.name),
  };
}

export interface MergeApprovalRow {
  id: string;
  environment: string;
  status: string;
  requestedBy: string;
  requestedByMe: boolean;
  approvals: Array<{ name: string; note: string }>;
  requiredApprovals: number;
  createdAt: string;
}

export interface PullReviewData {
  repository: RegisteredCodeRepository;
  meta: CodeRepository | null;
  pull: CodePull;
  files: CodePullFile[];
  diff: ParsedDiff | null;
  diffTooLarge: boolean;
  commits: CodeCommit[];
  reviews: CodeReview[];
  comments: CodeComment[];
  lineComments: CodeLineComment[];
  threads: LineThread[];
  statuses: CodeStatus[];
  rules: MergeCheckRule[];
  environments: string[];
  verdict: MergeCheckVerdict | null;
  codeOwners: CodeOwnersEvidence | null;
  /** Commit authors and committers (server logins), read when a V19 rule covers the target branch. */
  contributors: { complete: boolean; logins: string[] } | null;
  /** Review conversations, read when a V19 rule requires them resolved before merging. */
  conversations: ConversationEvidence | null;
  risk: PullRiskResult;
  botLogin: string | null;
  approvals: MergeApprovalRow[];
  /** The stack this pull request is part of (pull requests built on each other), when it is in one. */
  stack: PullStack | null;
  /** Signed commits and linear history for an open pull request (null once it's merged or closed). */
  history: HistoryVerdict | null;
  /** Credentials the commits add, read when a V19 rule blocks secrets on the target branch. Never the values. */
  secrets: SecretEvidence | null;
  /**
   * What the pull request changes in its lockfiles, for an open pull request. With the dependency rule on,
   * reviewed with the environments' policy; otherwise with the default policy, shown for information.
   */
  dependencies: { evidence: DependencyEvidence; required: boolean } | null;
  /**
   * How far an open pull request's branch is behind its target, and how V19's Update branch button would
   * bring it up to date ("none": the target requires signed commits the server wouldn't write).
   * `required` when a V19 rule requires it up to date before merging.
   */
  freshness: { evidence: FreshnessEvidence; required: boolean; updateStyle: "merge" | "rebase" | "none" } | null;
  /** People who can be asked for a review (the repository's assignees), for an open pull request; empty when unreadable. */
  assignees: string[];
}

/** Everything the pull request page shows. Never throws for server errors: returns the error code. */
export async function loadPullReview(
  organizationId: string,
  userId: string,
  owner: string,
  name: string,
  number: number,
  fetchImpl?: typeof fetch,
): Promise<{ ok: true; data: PullReviewData } | { ok: false; error: "forgejo_not_connected" | "repository_not_registered" | "pull_request_not_found" | ForgejoApiError }> {
  const opened = await openCodeRepository(organizationId, owner, name, fetchImpl);
  if (!opened.ok) return opened;
  const { client, credential, registered } = opened;
  try {
    const [pull, meta] = await Promise.all([client.getPull(number), client.getRepository().catch(() => null)]);
    if (!pull) return { ok: false, error: "pull_request_not_found" };
    const [files, diffText, commits, reviews, comments, statuses, botLogin, rules, openPulls] = await Promise.all([
      client.listPullFiles(number),
      client.getPullDiff(number),
      client.listPullCommits(number),
      client.listReviews(number),
      client.listComments(number),
      client.readStatuses(pull.headSha),
      client.tokenLogin(),
      loadMergeRules(organizationId, registered.id, "v19_code"),
      pull.state === "open" ? client.listOpenPulls().catch(() => []) : Promise.resolve([] as CodePull[]),
    ]);
    const loadedHistory = pull.state === "open" ? await loadHistory(client, pull) : null;
    const history = loadedHistory?.verdict ?? null;
    const stack = buildStacks(openPulls.map(toStackPull), `${registered.owner}/${registered.name}`).find((s) => s.entries.some((e) => e.number === pull.number)) ?? null;
    const diff = diffText === null ? null : parseUnifiedDiff(diffText);
    const lineComments = await client.listLineComments(number, reviews.map((review) => review.id), Object.fromEntries(reviews.map((review) => [review.id, review.commitId]))).catch(() => []);
    const environments = [...new Set(rules.filter((rule) => matchesPattern(pull.baseRef, rule.branchPattern)).map((rule) => rule.environmentName))].sort();

    const checkClient = createForgejoMergeCheckClient(credential, { owner: registered.owner, name: registered.name }, fetchImpl ? { fetchImpl } : {});
    const checkPull = toCheckPull(pull);
    let verdict: MergeCheckVerdict | null = null;
    let codeOwners: CodeOwnersEvidence | null = null;
    let contributors: { complete: boolean; logins: string[] } | null = null;
    let conversations: ConversationEvidence | null = null;
    let secrets: SecretEvidence | null = null;
    let dependencies: PullReviewData["dependencies"] = null;
    let freshness: PullReviewData["freshness"] = null;
    if (pull.state === "open") {
      const evaluated = await evaluatePull(checkClient, checkPull, rules, {
        botLogin,
        v19ApprovedEnvironments: (target) => v19ApprovedEnvironmentsFor(organizationId, registered.owner, registered.name, target).catch(() => []),
        v19Exceptions: (target) => v19ExceptionsFor(organizationId, registered.owner, registered.name, target).catch(() => ({})),
        conversations: () => loadConversationEvidence(organizationId, client, registered.id, pull.number),
        deployments: (target, targets) => loadDeploymentEvidence(organizationId, `${registered.owner}/${registered.name}`, target, targets),
        secrets: () => loadSecretEvidence(organizationId, client, registered.id, pull.number),
        dependencies: (target, policy) => loadDependencyEvidence(client, target.number, target.headSha, policy),
        freshness: (target) => loadFreshnessEvidence(organizationId, client, registered.id, target),
      });
      conversations = evaluated.conversations;
      secrets = evaluated.secrets;
      dependencies = evaluated.dependencies
        ? { evidence: evaluated.dependencies, required: true }
        : { evidence: await loadDependencyEvidence(client, pull.number, pull.headSha, []), required: false };
      const updateStyle = restackStyle(loadedHistory?.styles ?? { merge: null, rebase: null, squash: null }, { signedRequired: loadedHistory?.verdict.signedRequired ?? null, serverSigns: loadedHistory?.serverSigns ?? null });
      freshness = evaluated.freshness
        ? { evidence: evaluated.freshness, required: true, updateStyle }
        : { evidence: await loadFreshnessEvidence(organizationId, client, registered.id, checkPull), required: false, updateStyle };
      verdict = evaluated.verdict;
      codeOwners = evaluated.codeOwners;
      contributors = evaluated.contributors ? { complete: evaluated.contributors.complete, logins: [...evaluated.contributors.logins] } : null;
    }
    // Show owners on each file even when no rule requires them.
    if (!codeOwners) codeOwners = await collectCodeOwners(checkClient, checkPull).catch(() => null);

    const diffFiles = diff?.files ?? [];
    const risk = assessPullRisk({
      files: files.map((file) => ({ ...file, binary: diffFiles.find((d) => d.path === file.path)?.binary ?? false })),
      ...(diff ? { addedLines: addedLines(diff) } : {}),
    });

    return {
      ok: true,
      data: {
        repository: registered,
        meta,
        pull,
        files,
        diff,
        diffTooLarge: diffText === null,
        commits,
        reviews,
        comments,
        lineComments,
        threads: groupLineThreads(lineComments, await loadThreadMarks(organizationId, registered.id, pull.number)),
        statuses,
        rules,
        environments,
        verdict,
        codeOwners,
        contributors,
        conversations,
        risk,
        botLogin,
        approvals: await loadMergeApprovals(organizationId, userId, registered.owner, registered.name, pull.headSha),
        stack,
        history,
        secrets,
        dependencies,
        freshness,
        assignees: pull.state === "open" ? await client.listAssignees().catch(() => []) : [],
      },
    };
  } catch (error) {
    return { ok: false, error: forgejoErrorCode(error) };
  }
}

async function loadMergeApprovals(organizationId: string, userId: string, owner: string, name: string, headSha: string): Promise<MergeApprovalRow[]> {
  const rows = await prisma.deployApprovalRequest.findMany({
    where: { organizationId, repositoryFullName: mergeApprovalSubject(owner, name), commitSha: headSha, kind: MERGE_APPROVAL_KIND, expiresAt: { gt: new Date() } },
    orderBy: { createdAt: "desc" },
    select: { id: true, environmentId: true, status: true, requestedBy: true, approvals: true, requiredApprovals: true, createdAt: true },
    take: 20,
  }).catch(() => []);
  if (rows.length === 0) return [];
  const environments = await prisma.environment.findMany({ where: { organizationId, id: { in: [...new Set(rows.map((row) => row.environmentId))] } }, select: { id: true, name: true } }).catch(() => []);
  const userIds = [...new Set(rows.map((row) => row.requestedBy))];
  const users = await prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, name: true, email: true } }).catch(() => []);
  const nameOf = (id: string) => { const user = users.find((row) => row.id === id); return user?.name || user?.email || "A workspace member"; };
  return rows.map((row) => ({
    id: row.id,
    environment: environments.find((environment) => environment.id === row.environmentId)?.name ?? "Unknown environment",
    status: row.status,
    requestedBy: nameOf(row.requestedBy),
    requestedByMe: row.requestedBy === userId,
    approvals: (approvalsOf(row.approvals) as Array<{ userId: string; name?: string; email?: string; note?: string }>).map((approval) => ({ name: approval.name || approval.email || "An approver", note: approval.note ?? "" })),
    requiredApprovals: row.requiredApprovals,
    createdAt: row.createdAt.toISOString(),
  }));
}

export type MergeFromV19Error =
  | "forgejo_not_connected"
  | "repository_not_registered"
  | "pull_request_not_found"
  | "pull_request_closed"
  | "head_changed"
  | "merge_check_not_passing"
  | "has_conflicts"
  | HistoryRefusal
  | ForgejoApiError;

/**
 * Merges a pull request from V19. Runs the merge check again first: it must
 * pass for every environment the target branch feeds. The server still
 * applies its own branch protection, and refuses if the head moved.
 */
export async function mergePullFromV19(input: {
  organizationId: string;
  userId: string;
  userName: string;
  repository: string;
  number: number;
  style: MergeStyle;
  headSha: string;
  deleteBranch?: boolean;
  fetchImpl?: typeof fetch;
}): Promise<{ ok: true; mergedSha: string; environments: string[]; restacked: RestackOutcome[]; restackSummary: string; branchDeleted: boolean } | { ok: false; error: MergeFromV19Error; reasons?: string[] }> {
  const [owner, name] = input.repository.split("/");
  const opened = await openCodeRepository(input.organizationId, owner ?? "", name ?? "", input.fetchImpl);
  if (!opened.ok) return opened;
  const { client, credential, registered } = opened;
  try {
    const pull = await client.getPull(input.number);
    if (!pull) return { ok: false, error: "pull_request_not_found" };
    if (pull.state !== "open") return { ok: false, error: "pull_request_closed" };
    if (pull.headSha !== input.headSha) return { ok: false, error: "head_changed" };
    if (pull.mergeable === false) return { ok: false, error: "has_conflicts" };

    const verdict = await pullVerdict(input.organizationId, { client, credential, registered }, pull, input.fetchImpl);
    if (verdict.state !== "success") return { ok: false, error: "merge_check_not_passing", reasons: verdict.reasons };
    const history = await loadHistory(client, pull);
    const refusal = historyRefusal(history.verdict, input.style);
    if (refusal) return { ok: false, error: refusal.error, reasons: refusal.reasons };

    // Pull requests stacked on this one: merge without deleting the branch, move them, then delete it,
    // so the server never closes one because its target branch disappeared.
    const repoName = `${registered.owner}/${registered.name}`;
    const open = await client.listOpenPulls().catch(() => null);
    const plan = open ? restackPlan(pull, open.map(toStackPull), repoName) : [];
    // Only a complete list can show nothing is built on the branch (the list stops at 100).
    const complete = open !== null && open.length < OPEN_PULLS_LIMIT;
    const deleteNow = Boolean(input.deleteBranch) && complete && plan.length === 0;
    await client.mergePull(input.number, { style: input.style, headSha: pull.headSha, title: `${pull.title} (#${pull.number})`, deleteBranch: deleteNow });

    const restacked: RestackOutcome[] = [];
    // The stacked pull requests move onto this one's target, so its signing rule applies to the commits the server writes.
    const updateStyle = restackStyle(history.styles ?? { merge: null, rebase: null, squash: null }, { signedRequired: history.verdict.signedRequired, serverSigns: history.serverSigns });
    for (const step of plan) restacked.push(await restackOne(client, step, pull, input.userName, updateStyle));
    let branchDeleted = deleteNow;
    if (input.deleteBranch && !deleteNow && complete && restacked.every((o) => o.ok || o.error === "has_conflicts" || o.error === "needs_signed_update")) {
      branchDeleted = await client.deleteBranch(pull.headRef).then(() => true, () => false);
    }
    const kept = input.deleteBranch && !branchDeleted
      ? complete ? ` The branch ${pull.headRef} was kept.` : ` The branch ${pull.headRef} was kept because V19 couldn't see every open pull request that might be built on it.`
      : "";
    const restackSummary = `${restackSentence(pull.number, pull.baseRef, restacked)}${kept}`.trim();
    if (plan.length > 0) {
      await appendAuditEvent(prisma as unknown as AuditEventRepo, {
        organizationId: input.organizationId,
        kind: "forgejo.pull_restacked",
        subjectKind: "repository",
        subjectId: registered.id,
        outcome: restacked.every((o) => o.ok) ? "ok" : "error",
        summary: `After merging ${repoName}#${pull.number}: ${restackSummary}`,
        actorUserId: input.userId,
        detailJson: { merged: pull.number, mergedBranch: pull.headRef, movedTo: pull.baseRef, outcomes: restacked, branchDeleted },
      }).catch(() => undefined);
    }

    const scope = verdict.environments.length > 0 ? `V19's merge check passed for ${verdict.environments.join(", ")}` : "no V19 deploy rule covers this branch";
    const trialRules = verdict.trial?.rules ?? [];
    const trialNote = trialRules.length > 0 ? ` ${trialLine(trialRules)}` : "";
    const exceptedRules = verdict.excepted?.rules ?? [];
    const exceptionNote = exceptedRules.length > 0 ? ` ${exceptionLine(exceptedRules)}` : "";
    if (exceptedRules.length > 0) await markExceptionsUsed(input.organizationId, registered.owner, registered.name, pull.headSha).catch(() => undefined);
    await client.addComment(input.number, `Merged in V19 by **${input.userName}** (${input.style}, commit \`${pull.headSha.slice(0, 12)}\`): ${scope}.${trialNote}${exceptionNote}`).catch(() => undefined);
    await appendAuditEvent(prisma as unknown as AuditEventRepo, {
      organizationId: input.organizationId,
      kind: "forgejo.pull_merged",
      subjectKind: "repository",
      subjectId: registered.id,
      outcome: "ok",
      summary: `Merged ${registered.owner}/${registered.name}#${pull.number} into ${pull.baseRef} (${input.style}) at ${pull.headSha.slice(0, 12)}`,
      actorUserId: input.userId,
      detailJson: { number: pull.number, headSha: pull.headSha, targetBranch: pull.baseRef, style: input.style, environments: verdict.environments, approvedIn: verdict.approvedIn ?? null, trialReasons: verdict.trial?.reasons ?? [], trialRules, exceptedReasons: verdict.excepted?.reasons ?? [], exceptedRules },
    }).catch(() => undefined);
    return { ok: true, mergedSha: pull.headSha, environments: verdict.environments, restacked, restackSummary, branchDeleted };
  } catch (error) {
    return { ok: false, error: forgejoErrorCode(error) };
  }
}

/**
 * The pull request's history rules right now: signed commits (from branch protection on the target)
 * and linear history (from the repository's merge styles). Unreadable settings are null and never
 * count as a pass for signatures the branch requires.
 */
export async function loadHistory(client: ForgejoCodeClient, pull: CodePull): Promise<{ verdict: HistoryVerdict; styles: MergeStyleSettings | null; serverSigns: boolean | null }> {
  const [signedRequired, styles, commits, serverKey] = await Promise.all([
    client.signedCommitsRequired(pull.baseRef).catch(() => null),
    client.mergeStyleSettings().catch(() => null),
    client.listPullCommitSignatures(pull.number).catch(() => null),
    client.serverSigningKey().catch(() => ({ signs: null, keyIds: null })),
  ]);
  const serverSigns = serverKey.signs;
  const rules = { signedRequired, serverSigns, styles: styles ?? { merge: null, rebase: null, squash: null } };
  const verdict = historyVerdict((commits ?? []).map((commit) => ({ ...commit, verified: withServerKey(commit.verified, serverKey.keyIds) })), rules);
  if (!commits && signedRequired === true) {
    const problem = "V19 couldn't read this pull request's commits, so their signatures are not known";
    verdict.signatureProblems.push(problem);
    verdict.blocking.unshift(problem);
  }
  return { verdict, styles, serverSigns };
}

export type UpdateFromV19Error =
  | "forgejo_not_connected"
  | "repository_not_registered"
  | "pull_request_not_found"
  | "pull_request_closed"
  | "head_changed"
  | "already_up_to_date"
  | "needs_signed_update"
  | "has_conflicts"
  | ForgejoApiError;

/**
 * GitHub's Update branch, from V19: brings an open pull request's branch up to date with its target.
 * By merging the target into it, or by rebasing it in a repository that keeps linear history (the same
 * choice V19 makes when it restacks). When the target requires signed commits, only an update the
 * server signs will do (a merge, with the server's own key), so V19 refuses otherwise rather than
 * write unsigned commits. Refused when the head moved since the person looked, or when the branch is
 * already up to date (the server answers an error then). Audited `forgejo.branch_updated` and
 * commented on the pull request. The new head needs fresh approvals, as after any push.
 */
export async function updatePullFromV19(input: {
  organizationId: string;
  userId: string;
  userName: string;
  repository: string;
  number: number;
  headSha: string;
  fetchImpl?: typeof fetch;
}): Promise<{ ok: true; style: "merge" | "rebase"; behind: number; newHeadSha: string | null } | { ok: false; error: UpdateFromV19Error }> {
  const [owner, name] = input.repository.split("/");
  const opened = await openCodeRepository(input.organizationId, owner ?? "", name ?? "", input.fetchImpl);
  if (!opened.ok) return opened;
  const { client, registered } = opened;
  try {
    const pull = await client.getPull(input.number);
    if (!pull) return { ok: false, error: "pull_request_not_found" };
    if (pull.state !== "open") return { ok: false, error: "pull_request_closed" };
    if (pull.headSha !== input.headSha) return { ok: false, error: "head_changed" };
    const missing = await client.compare(pull.headSha, pull.baseRef);
    if (!missing) return { ok: false, error: "forgejo_api_failed" };
    if (missing.totalCommits === 0) return { ok: false, error: "already_up_to_date" };
    const history = await loadHistory(client, pull);
    const style = restackStyle(history.styles ?? { merge: null, rebase: null, squash: null }, { signedRequired: history.verdict.signedRequired, serverSigns: history.serverSigns });
    if (style === "none") return { ok: false, error: "needs_signed_update" };
    try {
      await client.updatePullBranch(pull.number, style);
    } catch (error) {
      const code = forgejoErrorCode(error);
      return { ok: false, error: code === "forgejo_conflict" ? "has_conflicts" : code };
    }
    const updated = await client.getPull(pull.number).catch(() => null);
    const newHeadSha = updated && updated.headSha !== pull.headSha ? updated.headSha : null;
    const how = style === "rebase" ? "rebased onto" : "merged";
    await client.addComment(pull.number, style === "rebase"
      ? `Brought up to date in V19 by **${input.userName}**: rebased onto \`${pull.baseRef}\` (${missing.totalCommits} commit${missing.totalCommits === 1 ? "" : "s"} behind). Approvals on the earlier commit no longer count.`
      : `Brought up to date in V19 by **${input.userName}**: merged \`${pull.baseRef}\` into this branch (${missing.totalCommits} commit${missing.totalCommits === 1 ? "" : "s"} behind). Approvals on the earlier commit no longer count.`).catch(() => undefined);
    await appendAuditEvent(prisma as unknown as AuditEventRepo, {
      organizationId: input.organizationId,
      kind: "forgejo.branch_updated",
      subjectKind: "repository",
      subjectId: registered.id,
      outcome: "ok",
      summary: `Brought ${registered.owner}/${registered.name}#${pull.number} up to date with ${pull.baseRef} (${how} ${missing.totalCommits} commit(s))`,
      actorUserId: input.userId,
      detailJson: { number: pull.number, headSha: pull.headSha, newHeadSha, targetBranch: pull.baseRef, style, behind: missing.totalCommits },
    }).catch(() => undefined);
    return { ok: true, style, behind: missing.totalCommits, newHeadSha };
  } catch (error) {
    return { ok: false, error: forgejoErrorCode(error) };
  }
}

/** V19's merge check for one pull request right now, the same one merging from V19 runs. */
export async function pullVerdict(
  organizationId: string,
  opened: { client: ForgejoCodeClient; credential: ForgejoCredential; registered: { id: string; owner: string; name: string } },
  pull: CodePull,
  fetchImpl?: typeof fetch,
  opts: { joiningQueue?: boolean } = {},
): Promise<MergeCheckVerdict> {
  const { client, credential, registered } = opened;
  const rules = await loadMergeRules(organizationId, registered.id, "v19_code");
  const checkClient = createForgejoMergeCheckClient(credential, { owner: registered.owner, name: registered.name }, fetchImpl ? { fetchImpl } : {});
  const botLogin = await client.tokenLogin();
  const { verdict } = await evaluatePull(checkClient, toCheckPull(pull), rules, {
    botLogin,
    v19ApprovedEnvironments: (target) => v19ApprovedEnvironmentsFor(organizationId, registered.owner, registered.name, target).catch(() => []),
    v19Exceptions: (target) => v19ExceptionsFor(organizationId, registered.owner, registered.name, target).catch(() => ({})),
    conversations: (target) => loadConversationEvidence(organizationId, client, registered.id, target.number),
    deployments: (target, targets) => loadDeploymentEvidence(organizationId, `${registered.owner}/${registered.name}`, target, targets),
    secrets: (target) => loadSecretEvidence(organizationId, client, registered.id, target.number),
    dependencies: (target, policy) => loadDependencyEvidence(client, target.number, target.headSha, policy),
    freshness: (target) => loadFreshnessEvidence(organizationId, client, registered.id, target, opts),
  });
  return verdict;
}

export function toStackPull(pull: CodePull): StackPull {
  return { number: pull.number, title: pull.title, headRef: pull.headRef, baseRef: pull.baseRef, headSha: pull.headSha, draft: pull.draft, headRepo: pull.headRepo };
}

/** Moves one stacked pull request onto the merged one's target and brings it up to date with it. */
async function restackOne(client: ForgejoCodeClient, step: RestackStep, merged: CodePull, userName: string, updateStyle: "merge" | "rebase" | "none" = "merge"): Promise<RestackOutcome> {
  try {
    await client.setPullBase(step.number, step.to);
  } catch {
    return { number: step.number, ok: false, error: "retarget_failed" };
  }
  if (updateStyle === "none") {
    await client.addComment(step.number, `#${merged.number}, which this pull request was stacked on, was merged in V19 by **${userName}**. V19 pointed this pull request at \`${step.to}\` but didn't update its branch: \`${step.to}\` requires signed commits, and the commits the server would write here (a rebase, or a merge without a server signing key) aren't signed. Rebase onto \`${step.to}\` yourself and push signed commits.`).catch(() => undefined);
    return { number: step.number, ok: false, error: "needs_signed_update" };
  }
  try {
    await client.updatePullBranch(step.number, updateStyle);
  } catch (error) {
    const conflict = forgejoErrorCode(error) === "forgejo_conflict";
    await client.addComment(step.number, conflict
      ? `#${merged.number}, which this pull request was stacked on, was merged in V19 by **${userName}**. V19 pointed this pull request at \`${step.to}\`, but bringing it up to date with \`${step.to}\` conflicts: merge \`${step.to}\` into this branch and resolve the conflict.`
      : `#${merged.number}, which this pull request was stacked on, was merged in V19 by **${userName}**. V19 pointed this pull request at \`${step.to}\` but couldn't bring its branch up to date; update it from the server.`).catch(() => undefined);
    return { number: step.number, ok: false, error: conflict ? "has_conflicts" : "update_failed" };
  }
  const updated = await client.getPull(step.number).catch(() => null);
  await client.addComment(step.number, `#${merged.number}, which this pull request was stacked on, was merged in V19 by **${userName}**. V19 pointed this pull request at \`${step.to}\` and ${updateStyle === "rebase" ? `rebased its branch onto \`${step.to}\` (the repository keeps linear history)` : `merged \`${step.to}\` into its branch`}${updated ? ` (now \`${updated.headSha.slice(0, 12)}\`)` : ""}, so its changes show on their own again. Approvals given on the earlier commit don't count for the new one.`).catch(() => undefined);
  return { number: step.number, ok: true, updatedSha: updated?.headSha ?? null };
}

/** Posts a comment on the pull request as V19, signed with the V19 user's name. */
export async function commentFromV19(input: {
  organizationId: string;
  userId: string;
  userName: string;
  repository: string;
  number: number;
  body: string;
  fetchImpl?: typeof fetch;
}): Promise<{ ok: true; id: number | null } | { ok: false; error: "forgejo_not_connected" | "repository_not_registered" | "pull_request_not_found" | ForgejoApiError }> {
  const [owner, name] = input.repository.split("/");
  const opened = await openCodeRepository(input.organizationId, owner ?? "", name ?? "", input.fetchImpl);
  if (!opened.ok) return opened;
  try {
    const pull = await opened.client.getPull(input.number);
    if (!pull) return { ok: false, error: "pull_request_not_found" };
    const result = await opened.client.addComment(input.number, `**${input.userName}** (via V19):\n\n${input.body}`);
    await appendAuditEvent(prisma as unknown as AuditEventRepo, {
      organizationId: input.organizationId,
      kind: "forgejo.pull_commented",
      subjectKind: "repository",
      subjectId: opened.registered.id,
      summary: `Commented on ${opened.registered.owner}/${opened.registered.name}#${pull.number}`,
      actorUserId: input.userId,
      detailJson: { number: pull.number, commentId: result.id },
    }).catch(() => undefined);
    return { ok: true, id: result.id };
  } catch (error) {
    return { ok: false, error: forgejoErrorCode(error) };
  }
}

/** Comments on one diff line as V19, on the commit the reviewer saw. */
export async function lineCommentFromV19(input: {
  organizationId: string;
  userId: string;
  userName: string;
  repository: string;
  number: number;
  headSha: string;
  path: string;
  side: "new" | "old";
  line: number;
  /** First line of a range on the new side (up to {@link MAX_RANGE_LINES} lines ending at `line`). */
  startLine?: number;
  body: string;
  fetchImpl?: typeof fetch;
}): Promise<{ ok: true; reviewId: number | null } | { ok: false; error: "forgejo_not_connected" | "repository_not_registered" | "pull_request_not_found" | "pull_request_closed" | "head_changed" | "range_invalid" | ForgejoApiError }> {
  const [owner, name] = input.repository.split("/");
  const opened = await openCodeRepository(input.organizationId, owner ?? "", name ?? "", input.fetchImpl);
  if (!opened.ok) return opened;
  try {
    const pull = await opened.client.getPull(input.number);
    if (!pull) return { ok: false, error: "pull_request_not_found" };
    if (pull.state !== "open") return { ok: false, error: "pull_request_closed" };
    // Line numbers belong to one commit: refuse rather than land a comment on the wrong line.
    if (pull.headSha !== input.headSha) return { ok: false, error: "head_changed" };
    // A range is anchored on its last line (the server has one line per comment); V19 keeps the
    // first line and a fingerprint of the lines in a hidden note, so it knows when they change.
    let marker = "";
    const startLine = input.startLine !== undefined && input.startLine < input.line ? input.startLine : null;
    if (startLine !== null) {
      if (input.side !== "new" || input.line - startLine + 1 > MAX_RANGE_LINES) return { ok: false, error: "range_invalid" };
      const file = await opened.client.readFile(pull.headSha, input.path);
      const lines = file?.kind === "text" ? linesOf(file.text, startLine, input.line) : null;
      if (!lines) return { ok: false, error: "range_invalid" };
      marker = rangeMarker(startLine, input.line, lines);
    }
    const result = await opened.client.addLineComment(input.number, {
      path: input.path,
      side: input.side,
      line: input.line,
      commitId: pull.headSha,
      body: `**${input.userName}** (via V19):\n\n${marker}${input.body}`,
    });
    await appendAuditEvent(prisma as unknown as AuditEventRepo, {
      organizationId: input.organizationId,
      kind: "forgejo.pull_line_commented",
      subjectKind: "repository",
      subjectId: opened.registered.id,
      summary: `Commented on ${input.path}:${startLine !== null ? `${startLine}-` : ""}${input.line} in ${opened.registered.owner}/${opened.registered.name}#${pull.number}`,
      actorUserId: input.userId,
      detailJson: { number: pull.number, path: input.path, side: input.side, line: input.line, startLine, headSha: pull.headSha, reviewId: result.reviewId },
    }).catch(() => undefined);
    return { ok: true, reviewId: result.reviewId };
  } catch (error) {
    return { ok: false, error: forgejoErrorCode(error) };
  }
}

/** Commit diffs V19 reads for a compare: the newest ones, at most this many. */
export const MAX_COMPARE_DIFFS = 10;

export interface CompareData {
  repository: RegisteredCodeRepository;
  meta: CodeRepository | null;
  branches: CodeBranch[];
  /** Tag names offered next to branches; comparing a tag shows the changes but opens no pull request. */
  tags: string[];
  /** Both sides are branches, so a pull request can be opened. */
  bothBranches: boolean;
  base: string;
  head: string;
  compare: CodeCompare | null;
  commitDiffs: Array<{ commit: CodeCommit; diff: ParsedDiff | null }>;
  files: CodePullFile[];
  risk: PullRiskResult;
  plan: MergePlan;
  existingPull: CodePull | null;
}

function aggregateFiles(diffs: ReadonlyArray<ParsedDiff | null>): { files: CodePullFile[]; binary: Set<string> } {
  const byPath = new Map<string, CodePullFile>();
  const binary = new Set<string>();
  for (const diff of diffs) {
    for (const file of diff?.files ?? [] as DiffFile[]) {
      if (file.binary) binary.add(file.path);
      const seen = byPath.get(file.path);
      if (!seen) {
        byPath.set(file.path, { path: file.path, previousPath: file.previousPath, status: file.status, additions: file.additions, deletions: file.deletions });
        continue;
      }
      seen.additions += file.additions;
      seen.deletions += file.deletions;
      if (file.status === "deleted") seen.status = seen.status === "added" ? "added" : "deleted";
    }
  }
  return { files: [...byPath.values()].sort((a, b) => a.path.localeCompare(b.path)), binary };
}

/**
 * What a new pull request from `head` into `base` would bring, before it is
 * opened. Branches that don't exist are replaced by sensible defaults; the
 * result says which branches it compared.
 */
export async function loadCompare(
  organizationId: string,
  owner: string,
  name: string,
  base: string,
  head: string,
  fetchImpl?: typeof fetch,
): Promise<{ ok: true; data: CompareData } | { ok: false; error: "forgejo_not_connected" | "repository_not_registered" | ForgejoApiError }> {
  const opened = await openCodeRepository(organizationId, owner, name, fetchImpl);
  if (!opened.ok) return opened;
  const { client, registered } = opened;
  try {
    const [meta, branches, rules, openPulls, tagRows] = await Promise.all([
      client.getRepository().catch(() => null),
      client.listBranches(),
      loadMergeRules(organizationId, registered.id, "v19_code"),
      client.listPulls("open").catch(() => [] as CodePull[]),
      client.listTags(1).catch(() => [] as CodeTag[]),
    ]);
    const tags = tagRows.map((tag) => tag.name);
    const branchNames = new Set(branches.map((branch) => branch.name));
    const names = new Set([...branchNames, ...tags]);
    // Unknown or missing branches fall back to the default branch, and the most recently updated other branch.
    if (!names.has(base)) base = meta?.defaultBranch && names.has(meta.defaultBranch) ? meta.defaultBranch : branches[0]?.name ?? base;
    if (!names.has(head)) head = [...branches].filter((branch) => branch.name !== base).sort((a, b) => (b.updatedAt ?? "").localeCompare(a.updatedAt ?? ""))[0]?.name ?? base;
    const plan = mergePlanFor(rules, base);
    const bothBranches = branchNames.has(base) && branchNames.has(head);
    const empty = { repository: registered, meta, branches, tags, bothBranches, base, head, compare: null, commitDiffs: [], files: [], risk: assessPullRisk({ files: [] }), plan, existingPull: null };
    if (!names.has(base) || !names.has(head) || base === head) return { ok: true, data: empty };
    const existingPull = bothBranches ? openPulls.find((pull) => pull.headRef === head && pull.baseRef === base) ?? null : null;
    const compare = await client.compare(base, head);
    if (!compare) return { ok: true, data: { ...empty, existingPull } };
    const newest = compare.commits.slice(-MAX_COMPARE_DIFFS);
    const texts = await Promise.all(newest.map((commit) => client.getCommitDiff(commit.sha).catch(() => null)));
    const commitDiffs = newest.map((commit, index) => ({ commit, diff: texts[index] === null ? null : parseUnifiedDiff(texts[index] as string) }));
    const { files, binary } = aggregateFiles(commitDiffs.map((entry) => entry.diff));
    const risk = assessPullRisk({
      files: files.map((file) => ({ ...file, binary: binary.has(file.path) })),
      addedLines: commitDiffs.flatMap((entry) => (entry.diff ? addedLines(entry.diff) : [])),
    });
    return { ok: true, data: { ...empty, existingPull, compare, commitDiffs, files, risk } };
  } catch (error) {
    return { ok: false, error: forgejoErrorCode(error) };
  }
}

/** Opens a pull request on the server from V19, with the V19 user's name in the description. */
export async function createPullFromV19(input: {
  organizationId: string;
  userId: string;
  userName: string;
  repository: string;
  base: string;
  head: string;
  title: string;
  body: string;
  fetchImpl?: typeof fetch;
}): Promise<{ ok: true; number: number } | { ok: false; error: "forgejo_not_connected" | "repository_not_registered" | "already_open" | "nothing_to_compare" | ForgejoApiError; number?: number }> {
  const [owner, name] = input.repository.split("/");
  const opened = await openCodeRepository(input.organizationId, owner ?? "", name ?? "", input.fetchImpl);
  if (!opened.ok) return opened;
  const { client, registered } = opened;
  try {
    const existing = (await client.listPulls("open")).find((pull) => pull.headRef === input.head && pull.baseRef === input.base);
    if (existing) return { ok: false, error: "already_open", number: existing.number };
    const compare = await client.compare(input.base, input.head);
    if (!compare || compare.totalCommits === 0) return { ok: false, error: "nothing_to_compare" };
    const body = `${input.body.trim()}${input.body.trim() ? "\n\n" : ""}_Opened in V19 by **${input.userName}**._`;
    const created = await client.createPull({ base: input.base, head: input.head, title: input.title, body });
    await appendAuditEvent(prisma as unknown as AuditEventRepo, {
      organizationId: input.organizationId,
      kind: "forgejo.pull_opened",
      subjectKind: "repository",
      subjectId: registered.id,
      summary: `Opened ${registered.owner}/${registered.name}#${created.number}: ${input.head} into ${input.base}`,
      actorUserId: input.userId,
      detailJson: { number: created.number, base: input.base, head: input.head, commits: compare.totalCommits },
    }).catch(() => undefined);
    // Ask the code owners for a review straight away, like GitHub (best-effort; the merge check run tries again).
    await (async () => {
      const { autoRequestCodeOwners } = await import("./reviewRequestServer");
      const checkClient = createForgejoMergeCheckClient(opened.credential, { owner: registered.owner, name: registered.name }, input.fetchImpl ? { fetchImpl: input.fetchImpl } : {});
      const botLogin = await client.tokenLogin();
      await autoRequestCodeOwners({
        organizationId: input.organizationId,
        registered,
        codeClient: client,
        checkClient,
        // Opened through V19's own account, so V19 is the server-side author.
        pull: { number: created.number, baseRef: input.base, authorLogin: botLogin ?? "", requestedReviewers: [] },
        botLogin,
        userId: input.userId,
      });
    })().catch(() => undefined);
    return { ok: true, number: created.number };
  } catch (error) {
    return { ok: false, error: forgejoErrorCode(error) };
  }
}

export { THREAD_RESOLVED_KIND, THREAD_REOPENED_KIND };

/** V19's resolve/reopen marks for one pull request's line conversations, oldest first (empty when unreadable). */
async function loadThreadMarks(organizationId: string, repositoryId: string, number: number): Promise<ThreadMark[]> {
  return readThreadMarks(organizationId, repositoryId, number).then((read) => read.marks, () => []);
}

export async function markThread(input: { organizationId: string; userId: string; registered: RegisteredCodeRepository; number: number; rootId: number; resolved: boolean; why: string }): Promise<boolean> {
  return appendAuditEvent(prisma as unknown as AuditEventRepo, {
    organizationId: input.organizationId,
    kind: input.resolved ? THREAD_RESOLVED_KIND : THREAD_REOPENED_KIND,
    subjectKind: "repository",
    subjectId: input.registered.id,
    summary: `${input.resolved ? "Resolved" : "Reopened"} a review conversation on ${input.registered.owner}/${input.registered.name}#${input.number}${input.why}`,
    actorUserId: input.userId,
    detailJson: { number: input.number, rootId: input.rootId },
  }).then((written) => written !== false, () => false);
}

/** Resolves or reopens a line conversation in V19, identified by its first comment. */
export async function setThreadResolvedFromV19(input: {
  organizationId: string;
  userId: string;
  repository: string;
  number: number;
  reviewId: number;
  rootId: number;
  resolved: boolean;
  fetchImpl?: typeof fetch;
}): Promise<{ ok: true } | { ok: false; error: "forgejo_not_connected" | "repository_not_registered" | "pull_request_not_found" | "comment_not_found" | "audit_unavailable" | ForgejoApiError }> {
  const [owner, name] = input.repository.split("/");
  const opened = await openCodeRepository(input.organizationId, owner ?? "", name ?? "", input.fetchImpl);
  if (!opened.ok) return opened;
  try {
    const pull = await opened.client.getPull(input.number);
    if (!pull) return { ok: false, error: "pull_request_not_found" };
    const comments = await opened.client.listLineComments(input.number, [input.reviewId]);
    if (!comments.some((comment) => comment.id === input.rootId)) return { ok: false, error: "comment_not_found" };
    // The state lives in the audit trail, so this write must succeed.
    const written = await markThread({ ...input, registered: opened.registered, why: "" });
    return written ? { ok: true } : { ok: false, error: "audit_unavailable" };
  } catch (error) {
    return { ok: false, error: forgejoErrorCode(error) };
  }
}

export type ApplySuggestionError =
  | "forgejo_not_connected"
  | "repository_not_registered"
  | "pull_request_not_found"
  | "pull_request_closed"
  | "head_changed"
  | "comment_not_found"
  | "no_suggestion"
  | "suggestion_outdated"
  | "fork_branch"
  | "file_not_editable"
  | "nothing_to_change"
  | ForgejoApiError;

/**
 * Commits a reviewer's suggested change to the pull request's branch, as
 * one commit on exactly the reviewed file. Refused when the branch moved
 * since the page loaded, or when the line no longer reads what the
 * reviewer saw (other pushes are fine), and the server refuses if the file
 * changed in between. Resolves the conversation.
 */
export async function applySuggestionFromV19(input: {
  organizationId: string;
  userId: string;
  userName: string;
  repository: string;
  number: number;
  headSha: string;
  reviewId: number;
  commentId: number;
  /** First comment of the conversation the suggestion is in (defaults to the suggestion itself). */
  rootId?: number;
  fetchImpl?: typeof fetch;
}): Promise<{ ok: true; commitSha: string | null } | { ok: false; error: ApplySuggestionError }> {
  const [owner, name] = input.repository.split("/");
  const opened = await openCodeRepository(input.organizationId, owner ?? "", name ?? "", input.fetchImpl);
  if (!opened.ok) return opened;
  const { client, registered } = opened;
  try {
    const pull = await client.getPull(input.number);
    if (!pull) return { ok: false, error: "pull_request_not_found" };
    if (pull.state !== "open") return { ok: false, error: "pull_request_closed" };
    if (pull.headSha !== input.headSha) return { ok: false, error: "head_changed" };
    if (pull.headRepo && pull.headRepo.toLowerCase() !== `${registered.owner}/${registered.name}`.toLowerCase()) return { ok: false, error: "fork_branch" };
    const comment = (await client.listLineComments(input.number, [input.reviewId])).find((row) => row.id === input.commentId);
    if (!comment) return { ok: false, error: "comment_not_found" };
    const suggestion = parseSuggestion(comment.body);
    if (!suggestion) return { ok: false, error: "no_suggestion" };
    if (comment.side !== "new") return { ok: false, error: "suggestion_outdated" };
    const file = await client.readFileForEdit(pull.headRef, comment.path);
    if (!file) return { ok: false, error: "file_not_editable" };
    // Apply only to the very lines the reviewer saw: same numbers, same text today.
    const target = suggestionTarget(file.text, comment.body, comment.line, comment.lineText, comment.commitId === pull.headSha);
    if (!target) return { ok: false, error: "suggestion_outdated" };
    const text = applySuggestionToText(file.text, target.end, suggestion.lines, target.start);
    if (text === null) return { ok: false, error: "suggestion_outdated" };
    if (text === file.text) return { ok: false, error: "nothing_to_change" };
    const via = /^\*\*(.{1,120}?)\*\* \(via V19\):\n\n/.exec(comment.body);
    const botLogin = via ? await client.tokenLogin() : null;
    const suggestedBy = via && botLogin && comment.login.toLowerCase() === botLogin ? via[1] : comment.login;
    const result = await client.updateFile({
      branch: pull.headRef,
      path: comment.path,
      sha: file.sha,
      text,
      message: `Apply suggestion from ${suggestedBy} to ${comment.path}\n\nSuggested in #${pull.number}, ${target.start === target.end ? `line ${target.end}` : `lines ${target.start}-${target.end}`}. Applied in V19 by ${input.userName}.`,
    });
    await appendAuditEvent(prisma as unknown as AuditEventRepo, {
      organizationId: input.organizationId,
      kind: "forgejo.pull_suggestion_applied",
      subjectKind: "repository",
      subjectId: registered.id,
      summary: `Applied a suggested change to ${comment.path}:${comment.line} on ${registered.owner}/${registered.name}#${pull.number}`,
      actorUserId: input.userId,
      detailJson: { number: pull.number, path: comment.path, line: comment.line, commentId: comment.id, branch: pull.headRef, fromSha: pull.headSha, commitSha: result.commitSha },
    }).catch(() => undefined);
    // Resolve the conversation (best-effort: the commit already landed).
    await markThread({ organizationId: input.organizationId, userId: input.userId, registered, number: pull.number, rootId: input.rootId ?? comment.id, resolved: true, why: " by applying its suggestion" });
    return { ok: true, commitSha: result.commitSha };
  } catch (error) {
    return { ok: false, error: forgejoErrorCode(error) };
  }
}

export type { ForgejoCodeClient };

/** An owner or admin allows one flagged credential on one open pull request, with a reason (audited). */
export async function allowSecretFromV19(input: {
  organizationId: string;
  userId: string;
  repository: string;
  number: number;
  fingerprint: string;
  reason: string;
  fetchImpl?: typeof fetch;
}): Promise<{ ok: true } | { ok: false; error: "forgejo_not_connected" | "repository_not_registered" | "pull_request_not_found" | "pull_request_closed" | "finding_not_found" | "already_allowed" | "secrets_unverifiable" | "not_recorded" | ForgejoApiError }> {
  const [owner, name] = input.repository.split("/");
  const opened = await openCodeRepository(input.organizationId, owner ?? "", name ?? "", input.fetchImpl);
  if (!opened.ok) return opened;
  const { client, registered } = opened;
  try {
    const pull = await client.getPull(input.number);
    if (!pull) return { ok: false, error: "pull_request_not_found" };
    if (pull.state !== "open") return { ok: false, error: "pull_request_closed" };
    return await allowSecretFinding({ organizationId: input.organizationId, userId: input.userId, client, repository: registered, number: input.number, fingerprint: input.fingerprint, reason: input.reason });
  } catch (error) {
    return { ok: false, error: forgejoErrorCode(error) };
  }
}
