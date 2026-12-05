import "server-only";

import { prisma } from "@/lib/db";
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";
import { forgejoErrorCode, type ForgejoApiError } from "./forgejoApi";
import { loadCodeWorkspace, loadPullReview, openCodeRepository, type RegisteredCodeRepository } from "./forgejoCode";
import { createForgejoCodeClient, type CodePull, type CodeRepository, type CodeStatus } from "./forgejoCodeClient";
import { loadBoard, type BoardCard } from "./forgejoIssues";
import { MERGE_APPROVAL_KIND, mergeApprovalSubject } from "./forgejoMergeApprovals";
import { buildCodeQueue, type CodeQueue, type QueueInput } from "./codeQueue";
import { buildChangeRecord, type ChangeRecord } from "./changeEvidence";
import { changeRecordSigner } from "./changeRecordSigning";
import { firstReviewTime, pullInsights, type InsightPull, type PullInsights } from "./pullInsights";

/**
 * Workspace-wide views of V19 Code: the queue of open pull requests across
 * every registered repository, one repository's insights, the change record
 * for one pull request, and one board across repositories.
 */

/** Repositories the queue and the cross-repository board read at most. */
export const WORKSPACE_REPO_LIMIT = 25;
/** Pull requests whose reviews the insights page reads, for first-review times. */
export const INSIGHT_REVIEW_SAMPLE = 30;

type OpenError = "forgejo_not_connected" | "repository_not_registered";

export interface WorkspaceQueue {
  queue: CodeQueue;
  repositories: number;
  /** Repositories the server didn't answer for. */
  unreachable: string[];
  /** True when more repositories are registered than the queue reads. */
  partial: boolean;
}

export async function loadWorkspaceQueue(organizationId: string, now = new Date(), fetchImpl?: typeof fetch): Promise<WorkspaceQueue | null> {
  const workspace = await loadCodeWorkspace(organizationId);
  if (!workspace) return null;
  const repositories = workspace.repositories.slice(0, WORKSPACE_REPO_LIMIT);
  const unreachable: string[] = [];
  const perRepo = await Promise.all(repositories.map(async (repository) => {
    const client = createForgejoCodeClient(workspace.credential, { owner: repository.owner, name: repository.name }, fetchImpl ? { fetchImpl } : {});
    try {
      const pulls = await client.listPulls("open", 1);
      return await Promise.all(pulls.map(async (pull) => ({ repository, pull, statuses: await client.readStatuses(pull.headSha).catch(() => null) as CodeStatus[] | null })));
    } catch {
      unreachable.push(`${repository.owner}/${repository.name}`);
      return [];
    }
  }));
  const rows = perRepo.flat();
  const pending = rows.length === 0 ? [] : await prisma.deployApprovalRequest.findMany({
    where: {
      organizationId,
      kind: MERGE_APPROVAL_KIND,
      status: "pending",
      expiresAt: { gt: now },
      repositoryFullName: { in: [...new Set(rows.map((row) => mergeApprovalSubject(row.repository.owner, row.repository.name)))] },
      commitSha: { in: [...new Set(rows.map((row) => row.pull.headSha))] },
    },
    select: { repositoryFullName: true, commitSha: true },
    take: 500,
  }).catch(() => [] as Array<{ repositoryFullName: string; commitSha: string }>);
  const inputs: QueueInput[] = rows.map(({ repository, pull, statuses }) => ({
    repository: { owner: repository.owner, name: repository.name },
    pull: { number: pull.number, title: pull.title, draft: pull.draft, headSha: pull.headSha, updatedAt: pull.updatedAt, authorLogin: pull.authorLogin, baseRef: pull.baseRef, additions: pull.additions, deletions: pull.deletions },
    statuses,
    pendingApprovals: pending.filter((row) => row.repositoryFullName === mergeApprovalSubject(repository.owner, repository.name) && row.commitSha === pull.headSha).length,
  }));
  return { queue: buildCodeQueue(inputs, now), repositories: repositories.length, unreachable: unreachable.sort(), partial: workspace.repositories.length > repositories.length };
}

export interface InsightsData {
  repo: CodeRepository | null;
  insights: PullInsights;
  /** Pull requests read (most recently updated first). */
  read: number;
}

export async function loadRepositoryInsights(organizationId: string, owner: string, name: string, now = new Date(), fetchImpl?: typeof fetch): Promise<{ ok: true; data: InsightsData } | { ok: false; error: OpenError | ForgejoApiError }> {
  const opened = await openCodeRepository(organizationId, owner, name, fetchImpl);
  if (!opened.ok) return opened;
  const { client } = opened;
  try {
    const [repo, closed1, closed2, closed3, open1, open2] = await Promise.all([
      client.getRepository().catch(() => null),
      client.listPulls("closed", 1),
      client.listPulls("closed", 2),
      client.listPulls("closed", 3),
      client.listPulls("open", 1),
      client.listPulls("open", 2),
    ]);
    const seen = new Set<number>();
    const pulls: CodePull[] = [...closed1, ...closed2, ...closed3, ...open1, ...open2].filter((pull) => (seen.has(pull.number) ? false : (seen.add(pull.number), true)));
    const sample = pulls
      .filter((pull) => pull.state === "merged" || pull.state === "open")
      .sort((a, b) => (b.updatedAt ?? "").localeCompare(a.updatedAt ?? ""))
      .slice(0, INSIGHT_REVIEW_SAMPLE);
    const firstReviewAt = new Map<number, string | null>();
    await Promise.all(sample.map(async (pull) => {
      const reviews = await client.listReviews(pull.number).catch(() => null);
      if (reviews) firstReviewAt.set(pull.number, firstReviewTime(reviews, pull.authorLogin));
    }));
    const insightPulls: InsightPull[] = pulls.map((pull) => ({ number: pull.number, title: pull.title, state: pull.state as InsightPull["state"], draft: pull.draft, createdAt: pull.createdAt, mergedAt: pull.mergedAt, additions: pull.additions, deletions: pull.deletions, authorLogin: pull.authorLogin }));
    return { ok: true, data: { repo, insights: pullInsights({ pulls: insightPulls, firstReviewAt, now }), read: pulls.length } };
  } catch (error) {
    return { ok: false, error: forgejoErrorCode(error) };
  }
}

export const CHANGE_RECORD_EXPORTED_KIND = "forgejo.change_record_exported";

/** The change record for one pull request, and an audit entry saying who downloaded it. */
export async function exportChangeRecord(input: {
  organizationId: string;
  userId: string;
  userName: string;
  owner: string;
  name: string;
  number: number;
  now?: Date;
  fetchImpl?: typeof fetch;
}): Promise<{ ok: true; record: ChangeRecord } | { ok: false; error: OpenError | "pull_request_not_found" | ForgejoApiError }> {
  const loaded = await loadPullReview(input.organizationId, input.userId, input.owner, input.name, input.number, input.fetchImpl);
  if (!loaded.ok) return loaded;
  const data = loaded.data;
  const activity = await loadPullActivity(input.organizationId, data.repository, data.pull.number);
  const record = buildChangeRecord({
    server: new URL(data.repository.remoteUrl).origin,
    repository: { owner: data.repository.owner, name: data.repository.name },
    pull: data.pull,
    commits: data.commits,
    files: data.files,
    reviews: data.reviews,
    statuses: data.statuses,
    environments: data.environments,
    verdict: data.verdict,
    codeOwners: data.codeOwners,
    contributors: data.contributors,
    risk: data.risk,
    approvals: data.approvals,
    activity,
    generatedAt: input.now ?? new Date(),
    generatedBy: input.userName,
  }, changeRecordSigner(process.env.AUDIT_SIGNING_KEY));
  await appendAuditEvent(prisma as unknown as AuditEventRepo, {
    organizationId: input.organizationId,
    kind: CHANGE_RECORD_EXPORTED_KIND,
    subjectKind: "repository",
    subjectId: data.repository.id,
    summary: `Downloaded the change record for ${data.repository.owner}/${data.repository.name}#${data.pull.number}`,
    actorUserId: input.userId,
    detailJson: { number: data.pull.number, headSha: data.pull.headSha, digest: record.digest, signatureKeyId: record.signature?.keyId ?? null },
  });
  return { ok: true, record };
}

/** Every V19 action logged against one pull request, oldest first. */
export async function loadPullActivity(organizationId: string, repository: RegisteredCodeRepository, number: number): Promise<Array<{ at: string; kind: string; summary: string; actor: string | null }>> {
  const rows = await prisma.auditEvent.findMany({
    where: { organizationId, subjectKind: "repository", subjectId: repository.id, kind: { startsWith: "forgejo." }, detailJson: { path: ["number"], equals: number } },
    orderBy: { createdAt: "asc" },
    select: { kind: true, summary: true, actorUserId: true, createdAt: true },
    take: 200,
  }).catch(() => [] as Array<{ kind: string; summary: string; actorUserId: string | null; createdAt: Date }>);
  const ids = [...new Set(rows.flatMap((row) => (row.actorUserId ? [row.actorUserId] : [])))];
  const users = ids.length ? await prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, email: true } }).catch(() => []) : [];
  return rows.map((row) => {
    const user = users.find((candidate) => candidate.id === row.actorUserId);
    return { at: row.createdAt.toISOString(), kind: row.kind, summary: row.summary, actor: row.actorUserId ? user?.name || user?.email || "A workspace member" : null };
  });
}

export interface WorkspaceBoardCard extends BoardCard { repository: string }

export interface WorkspaceBoard {
  cards: WorkspaceBoardCard[];
  repositories: string[];
  unreachable: string[];
  partial: boolean;
}

/** One board across every registered repository (or the ones named). */
export async function loadWorkspaceBoard(organizationId: string, only: readonly string[] = [], fetchImpl?: typeof fetch): Promise<WorkspaceBoard | null> {
  const workspace = await loadCodeWorkspace(organizationId);
  if (!workspace) return null;
  const wanted = new Set(only.map((value) => value.toLowerCase()));
  const all = workspace.repositories.filter((repository) => wanted.size === 0 || wanted.has(`${repository.owner}/${repository.name}`.toLowerCase()));
  const repositories = all.slice(0, WORKSPACE_REPO_LIMIT);
  const unreachable: string[] = [];
  const boards = await Promise.all(repositories.map(async (repository) => {
    const full = `${repository.owner}/${repository.name}`;
    const loaded = await loadBoard(organizationId, repository.owner, repository.name, null, fetchImpl).catch(() => null);
    if (!loaded || !loaded.ok) { unreachable.push(full); return []; }
    return loaded.data.cards.map((card) => ({ ...card, repository: full }));
  }));
  return { cards: boards.flat(), repositories: repositories.map((repository) => `${repository.owner}/${repository.name}`), unreachable: unreachable.sort(), partial: all.length > repositories.length };
}
