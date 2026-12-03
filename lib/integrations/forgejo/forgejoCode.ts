import "server-only";

import { prisma } from "@/lib/db";
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";
import { matchesPattern } from "@/lib/releaseops/branchValidationEvaluator";
import { approvalsOf } from "@/lib/releaseops/deployApprovals";
import { loadForgejoCredential } from "./forgejoConnection";
import type { ForgejoCredential } from "./forgejoServer";
import { forgejoErrorCode, type ForgejoApiError } from "./forgejoApi";
import { createForgejoCodeClient, type CodeComment, type CodeCommit, type CodePull, type CodeRepository, type CodePullFile, type CodeReview, type CodeStatus, type ForgejoCodeClient, type MergeStyle } from "./forgejoCodeClient";
import { collectCodeOwners, createForgejoMergeCheckClient, evaluatePull, type ForgejoOpenPullRequest } from "./forgejoMergeCheckClient";
import { loadMergeRules } from "./forgejoMergeCheckRun";
import { MERGE_APPROVAL_KIND, mergeApprovalSubject, v19ApprovedEnvironmentsFor } from "./forgejoMergeApprovals";
import type { CodeOwnersEvidence, MergeCheckRule, MergeCheckVerdict } from "./mergeCheck";
import { addedLines, parseUnifiedDiff, type ParsedDiff } from "./unifiedDiff";
import { assessPullRisk, type PullRiskResult } from "./pullRisk";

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
  statuses: CodeStatus[];
  rules: MergeCheckRule[];
  environments: string[];
  verdict: MergeCheckVerdict | null;
  codeOwners: CodeOwnersEvidence | null;
  risk: PullRiskResult;
  botLogin: string | null;
  approvals: MergeApprovalRow[];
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
    const [files, diffText, commits, reviews, comments, statuses, botLogin, rules] = await Promise.all([
      client.listPullFiles(number),
      client.getPullDiff(number),
      client.listPullCommits(number),
      client.listReviews(number),
      client.listComments(number),
      client.readStatuses(pull.headSha),
      client.tokenLogin(),
      loadMergeRules(organizationId, registered.id),
    ]);
    const diff = diffText === null ? null : parseUnifiedDiff(diffText);
    const environments = [...new Set(rules.filter((rule) => matchesPattern(pull.baseRef, rule.branchPattern)).map((rule) => rule.environmentName))].sort();

    const checkClient = createForgejoMergeCheckClient(credential, { owner: registered.owner, name: registered.name }, fetchImpl ? { fetchImpl } : {});
    const checkPull = toCheckPull(pull);
    let verdict: MergeCheckVerdict | null = null;
    let codeOwners: CodeOwnersEvidence | null = null;
    if (pull.state === "open") {
      const evaluated = await evaluatePull(checkClient, checkPull, rules, {
        botLogin,
        v19ApprovedEnvironments: (target) => v19ApprovedEnvironmentsFor(organizationId, registered.owner, registered.name, target).catch(() => []),
      });
      verdict = evaluated.verdict;
      codeOwners = evaluated.codeOwners;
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
        statuses,
        rules,
        environments,
        verdict,
        codeOwners,
        risk,
        botLogin,
        approvals: await loadMergeApprovals(organizationId, userId, registered.owner, registered.name, pull.headSha),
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
}): Promise<{ ok: true; mergedSha: string; environments: string[] } | { ok: false; error: MergeFromV19Error; reasons?: string[] }> {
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

    const rules = await loadMergeRules(input.organizationId, registered.id);
    const checkClient = createForgejoMergeCheckClient(credential, { owner: registered.owner, name: registered.name }, input.fetchImpl ? { fetchImpl: input.fetchImpl } : {});
    const botLogin = await client.tokenLogin();
    const { verdict } = await evaluatePull(checkClient, toCheckPull(pull), rules, {
      botLogin,
      v19ApprovedEnvironments: (target) => v19ApprovedEnvironmentsFor(input.organizationId, registered.owner, registered.name, target).catch(() => []),
    });
    if (verdict.state !== "success") return { ok: false, error: "merge_check_not_passing", reasons: verdict.reasons };

    await client.mergePull(input.number, { style: input.style, headSha: pull.headSha, title: `${pull.title} (#${pull.number})`, deleteBranch: input.deleteBranch });

    const scope = verdict.environments.length > 0 ? `V19's merge check passed for ${verdict.environments.join(", ")}` : "no V19 deploy rule covers this branch";
    await client.addComment(input.number, `Merged in V19 by **${input.userName}** (${input.style}, commit \`${pull.headSha.slice(0, 12)}\`): ${scope}.`).catch(() => undefined);
    await appendAuditEvent(prisma as unknown as AuditEventRepo, {
      organizationId: input.organizationId,
      kind: "forgejo.pull_merged",
      subjectKind: "repository",
      subjectId: registered.id,
      outcome: "ok",
      summary: `Merged ${registered.owner}/${registered.name}#${pull.number} into ${pull.baseRef} (${input.style}) at ${pull.headSha.slice(0, 12)}`,
      actorUserId: input.userId,
      detailJson: { number: pull.number, headSha: pull.headSha, targetBranch: pull.baseRef, style: input.style, environments: verdict.environments, approvedIn: verdict.approvedIn ?? null },
    }).catch(() => undefined);
    return { ok: true, mergedSha: pull.headSha, environments: verdict.environments };
  } catch (error) {
    return { ok: false, error: forgejoErrorCode(error) };
  }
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

export type { ForgejoCodeClient };
