import "server-only";

/**
 * V19 Code merge queue: the server side. Adds and removes pull requests, and runs the queue for a
 * repository on each tick (the one-minute cron, and right after someone adds a pull request):
 * gathers the facts, asks planQueue what to do, and does it on the V19 Code server.
 *
 * A test of entry N is a branch v19-queue/<base>/pr-<n> made from the pull request's head with the
 * branch it's tested on (the base, or the test branch of the entry ahead) merged into it, using the
 * server's own "update branch" on a short-lived helper pull request that is closed straight away.
 * The repository's CI runs on that branch like on any push. Nothing is force-pushed, and the pull
 * request's own branch is never changed by the queue.
 */

import { randomUUID } from "node:crypto";
import { prisma } from "@/lib/db";
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";
import { forgejoErrorCode, type ForgejoApiError } from "./forgejoApi";
import { MERGE_STYLES, type ForgejoCodeClient, type MergeStyle } from "./forgejoCodeClient";
import { loadHistory, mergePullFromV19, openCodeRepository, pullVerdict } from "./forgejoCode";
import { historyRefusal, type HistoryRefusal } from "./historyRules";
import {
  ACTIVE_STATES,
  checksOutcome,
  FAIL_TEXT,
  inQueueOrder,
  planQueue,
  queueBranchName,
  REMOVE_TEXT,
  type EntryFacts,
  type FailReason,
  type QueueAction,
  type QueueEntry,
  type QueueState,
} from "./mergeQueue";

interface Row {
  id: string;
  organizationId: string;
  repositoryId: string;
  baseRef: string;
  number: number;
  title: string;
  headSha: string;
  style: string;
  deleteBranch: boolean;
  state: string;
  testBranch: string | null;
  testSha: string | null;
  testedOnEntryId: string | null;
  testedOnTree: string | null;
  testStartedAt: Date | null;
  reason: string | null;
  reasonContexts: string[];
  queuedByUserId: string;
  queuedByName: string;
  mergedSha: string | null;
  mergeAttempts: number;
  enqueuedAt: Date;
  finishedAt: Date | null;
  updatedAt: Date;
}

/** The narrow slice of the database client the queue uses (tests pass a fake). */
export interface QueueDb {
  codeMergeQueueEntry: {
    findMany(args: unknown): Promise<Row[]>;
    findFirst(args: unknown): Promise<Row | null>;
    create(args: unknown): Promise<Row>;
    updateMany(args: unknown): Promise<{ count: number }>;
  };
}

const db = () => prisma as unknown as QueueDb;

/** A test still without a commit this long after it was claimed is set up again. */
const STUCK_SETUP_MS = 5 * 60_000;
/**
 * A merge claimed this long ago with no outcome written (the run was cut off mid-merge, or the result
 * couldn't be saved) is released so a later tick can try again. Far longer than one run (60 s), so a
 * merge still in progress is never released. Trying again is safe: the merge re-checks the base and the
 * head commit first, and a pull request that did merge shows as closed and leaves the queue.
 */
const STUCK_MERGE_MS = 5 * 60_000;
/** Server refusals of a passed entry's merge before it counts as refused. */
const MAX_MERGE_ATTEMPTS = 3;

function toEntry(row: Row): QueueEntry {
  return {
    id: row.id,
    number: row.number,
    headSha: row.headSha,
    state: row.state as QueueState,
    testBranch: row.testBranch,
    testSha: row.testSha,
    testedOnEntryId: row.testedOnEntryId,
    testStartedAt: row.testStartedAt,
    enqueuedAt: row.enqueuedAt,
  };
}

async function audit(organizationId: string, repositoryId: string, kind: string, summary: string, actorUserId: string | null, detail: Record<string, unknown>, outcome: "ok" | "error" = "ok") {
  await appendAuditEvent(prisma as unknown as AuditEventRepo, {
    organizationId, kind, subjectKind: "repository", subjectId: repositoryId, outcome, summary, actorUserId: actorUserId ?? undefined, detailJson: detail,
  }).catch(() => undefined);
}

export type EnqueueError =
  | ForgejoApiError
  | "repository_not_registered"
  | "forgejo_not_connected"
  | "pull_request_not_found"
  | "pull_request_closed"
  | "head_changed"
  | "has_conflicts"
  | "merge_check_not_passing"
  | HistoryRefusal
  | "already_queued"
  | "invalid_payload"
  | "migration_pending";

/**
 * Adds a pull request to its target branch's queue. It must be open, conflict-free and pass V19's
 * merge check (approvals, tickets, code owners) on the commit the person is looking at; the queue
 * then tests it together with everything ahead of it.
 */
export async function enqueuePull(input: {
  organizationId: string;
  userId: string;
  userName: string;
  repository: string;
  number: number;
  headSha: string;
  style: MergeStyle;
  deleteBranch: boolean;
  fetchImpl?: typeof fetch;
  database?: QueueDb;
}): Promise<{ ok: true; id: string; position: number } | { ok: false; error: EnqueueError; reasons?: string[] }> {
  if (!MERGE_STYLES.includes(input.style)) return { ok: false, error: "invalid_payload" };
  const [owner, name] = input.repository.split("/");
  const opened = await openCodeRepository(input.organizationId, owner ?? "", name ?? "", input.fetchImpl);
  if (!opened.ok) return opened;
  const { client, registered } = opened;
  const store = input.database ?? db();
  try {
    const pull = await client.getPull(input.number);
    if (!pull) return { ok: false, error: "pull_request_not_found" };
    if (pull.state !== "open") return { ok: false, error: "pull_request_closed" };
    if (pull.headSha !== input.headSha) return { ok: false, error: "head_changed" };
    if (pull.mergeable === false) return { ok: false, error: "has_conflicts" };
    const verdict = await pullVerdict(input.organizationId, opened, pull, input.fetchImpl);
    if (verdict.state !== "success") return { ok: false, error: "merge_check_not_passing", reasons: verdict.reasons };
    const refusal = historyRefusal((await loadHistory(client, pull)).verdict, input.style);
    if (refusal) return { ok: false, error: refusal.error, reasons: refusal.reasons };

    const existing = await store.codeMergeQueueEntry.findFirst({ where: { organizationId: input.organizationId, repositoryId: registered.id, number: pull.number, state: { in: [...ACTIVE_STATES] } } });
    if (existing) return { ok: false, error: "already_queued" };
    const row = await store.codeMergeQueueEntry.create({
      data: {
        id: `mq_${randomUUID()}`,
        organizationId: input.organizationId,
        repositoryId: registered.id,
        baseRef: pull.baseRef,
        number: pull.number,
        title: pull.title.slice(0, 255),
        headSha: pull.headSha,
        style: input.style,
        deleteBranch: input.deleteBranch,
        state: "queued",
        queuedByUserId: input.userId,
        queuedByName: input.userName.slice(0, 120),
      },
    });
    const ahead = await store.codeMergeQueueEntry.findMany({ where: { organizationId: input.organizationId, repositoryId: registered.id, baseRef: pull.baseRef, state: { in: [...ACTIVE_STATES] } }, select: { id: true } });
    await client.addComment(pull.number, `Added to the V19 merge queue for \`${pull.baseRef}\` by **${input.userName}** (${input.style}). V19 tests it together with \`${pull.baseRef}\` and the pull requests ahead of it, then merges it in order. A new push takes it out of the queue.`).catch(() => undefined);
    await audit(input.organizationId, registered.id, "forgejo.merge_queue_added", `${input.repository}#${pull.number} added to the merge queue for ${pull.baseRef}`, input.userId, { number: pull.number, headSha: pull.headSha, baseRef: pull.baseRef, style: input.style });
    return { ok: true, id: row.id, position: ahead.length };
  } catch (error) {
    if (isMissingTable(error)) return { ok: false, error: "migration_pending" };
    if (isUniqueViolation(error)) return { ok: false, error: "already_queued" };
    return { ok: false, error: forgejoErrorCode(error) };
  }
}

/** Takes a pull request out of the queue (a person's choice); everything behind it is tested again without it. */
export async function dequeuePull(input: {
  organizationId: string;
  userId: string;
  userName: string;
  repository: string;
  number: number;
  fetchImpl?: typeof fetch;
  database?: QueueDb;
}): Promise<{ ok: true } | { ok: false; error: EnqueueError | "not_queued" }> {
  const [owner, name] = input.repository.split("/");
  const opened = await openCodeRepository(input.organizationId, owner ?? "", name ?? "", input.fetchImpl);
  if (!opened.ok) return opened;
  const { client, registered } = opened;
  const store = input.database ?? db();
  try {
    const row = await store.codeMergeQueueEntry.findFirst({ where: { organizationId: input.organizationId, repositoryId: registered.id, number: input.number, state: { in: [...ACTIVE_STATES] } } });
    if (!row) return { ok: false, error: "not_queued" };
    const done = await store.codeMergeQueueEntry.updateMany({ where: { id: row.id, state: row.state }, data: { state: "removed", reason: "by_person", finishedAt: new Date() } });
    if (done.count === 0) return { ok: false, error: "not_queued" };
    if (row.testBranch) await client.deleteBranch(row.testBranch).catch(() => undefined);
    await requeueBehind(store, client, input.organizationId, registered.id, row);
    await client.addComment(input.number, `Taken out of the V19 merge queue by **${input.userName}**.`).catch(() => undefined);
    await audit(input.organizationId, registered.id, "forgejo.merge_queue_removed", `${input.repository}#${input.number} taken out of the merge queue`, input.userId, { number: input.number, reason: "by_person" });
    return { ok: true };
  } catch (error) {
    if (isMissingTable(error)) return { ok: false, error: "migration_pending" };
    return { ok: false, error: forgejoErrorCode(error) };
  }
}

/** Every test built on top of a removed entry goes back to waiting, so it is rebuilt without it. */
async function requeueBehind(store: QueueDb, client: ForgejoCodeClient, organizationId: string, repositoryId: string, gone: Row) {
  const rows = await store.codeMergeQueueEntry.findMany({ where: { organizationId, repositoryId, baseRef: gone.baseRef, state: { in: ["testing", "passed"] } } });
  const behind = rows.filter((row) => row.enqueuedAt.getTime() > gone.enqueuedAt.getTime() || (row.enqueuedAt.getTime() === gone.enqueuedAt.getTime() && row.number > gone.number));
  for (const row of behind) await resetToQueued(store, client, row);
}

async function resetToQueued(store: QueueDb, client: ForgejoCodeClient, row: Row) {
  const done = await store.codeMergeQueueEntry.updateMany({ where: { id: row.id, state: row.state }, data: { state: "queued", testBranch: null, testSha: null, testedOnEntryId: null, testedOnTree: null, testStartedAt: null, reason: null, reasonContexts: [], finishedAt: null } });
  if (done.count === 0) return;
  const oldBranch = row.testBranch;
  Object.assign(row, { state: "queued", testBranch: null, testSha: null, testedOnEntryId: null, testedOnTree: null, testStartedAt: null });
  if (oldBranch) await client.deleteBranch(oldBranch).catch(() => undefined);
}

export interface QueueViewEntry extends QueueEntry {
  baseRef: string;
  title: string;
  queuedByName: string;
  reason: string | null;
  reasonContexts: string[];
  finishedAt: Date | null;
  mergedSha: string | null;
}

export interface QueueView {
  /** Active entries, first added first. */
  active: QueueViewEntry[];
  /** The last ten that left the queue, newest first. */
  recent: QueueViewEntry[];
}

function toViewEntry(row: Row): QueueViewEntry {
  return { ...toEntry(row), baseRef: row.baseRef, title: row.title, queuedByName: row.queuedByName, reason: row.reason, reasonContexts: row.reasonContexts, finishedAt: row.finishedAt, mergedSha: row.mergedSha };
}

/** The queue of one repository. Null when it can't be read (for example before the migration ran). */
export async function readQueue(organizationId: string, repositoryId: string, database: QueueDb = db()): Promise<QueueView | null> {
  try {
    const active = await database.codeMergeQueueEntry.findMany({ where: { organizationId, repositoryId, state: { in: [...ACTIVE_STATES] } }, orderBy: [{ enqueuedAt: "asc" }, { number: "asc" }], take: 100 });
    const recent = await database.codeMergeQueueEntry.findMany({ where: { organizationId, repositoryId, state: { in: ["merged", "failed", "removed"] } }, orderBy: { finishedAt: "desc" }, take: 10 });
    return { active: active.map(toViewEntry), recent: recent.map(toViewEntry) };
  } catch {
    return null;
  }
}

/**
 * Runs the queue of every repository in a workspace that has pull requests waiting. Each repository
 * and target branch is independent; one failing never stops the others.
 */
export async function runMergeQueues(organizationId: string, opts: { fetchImpl?: typeof fetch; now?: Date; database?: QueueDb } = {}): Promise<{ repositories: number; actions: number }> {
  const store = opts.database ?? db();
  const rows = await store.codeMergeQueueEntry.findMany({ where: { organizationId, state: { in: [...ACTIVE_STATES] } }, take: 500 });
  const repositoryIds = [...new Set(rows.map((row) => row.repositoryId))];
  let actions = 0;
  for (const repositoryId of repositoryIds) {
    actions += await runRepositoryQueue(organizationId, repositoryId, rows.filter((row) => row.repositoryId === repositoryId), { ...opts, database: store }).catch(() => 0);
  }
  return { repositories: repositoryIds.length, actions };
}

async function runRepositoryQueue(organizationId: string, repositoryId: string, rows: Row[], opts: { fetchImpl?: typeof fetch; now?: Date; database: QueueDb }): Promise<number> {
  const repo = await prisma.repository.findFirst({ where: { id: repositoryId, organizationId }, select: { remoteOwner: true, remoteName: true } }).catch(() => null) as { remoteOwner: string | null; remoteName: string | null } | null;
  if (!repo?.remoteOwner || !repo.remoteName) return 0;
  const opened = await openCodeRepository(organizationId, repo.remoteOwner, repo.remoteName, opts.fetchImpl);
  if (!opened.ok) return 0;
  const repository = `${opened.registered.owner}/${opened.registered.name}`;
  let count = 0;
  for (const baseRef of [...new Set(rows.map((row) => row.baseRef))]) {
    count += await tickBranch({ organizationId, repositoryId, repository, client: opened.client, rows: rows.filter((row) => row.baseRef === baseRef), baseRef, now: opts.now ?? new Date(), store: opts.database, fetchImpl: opts.fetchImpl });
  }
  return count;
}

/** One tick of one target branch's queue. Exported for tests. */
export async function tickBranch(ctx: {
  organizationId: string;
  repositoryId: string;
  repository: string;
  client: ForgejoCodeClient;
  rows: Row[];
  baseRef: string;
  now: Date;
  store: QueueDb;
  fetchImpl?: typeof fetch;
}): Promise<number> {
  const { client, now, store } = ctx;
  // A test claimed but never set up (the run stopped part-way) goes back to waiting after a few minutes,
  // and a merge claimed but never finished is released the same way.
  for (const row of ctx.rows) {
    if (row.state === "testing" && !row.testSha && row.testStartedAt && now.getTime() - row.testStartedAt.getTime() > STUCK_SETUP_MS) {
      await resetToQueued(store, client, row);
      row.state = "queued";
      row.testBranch = null;
      row.testStartedAt = null;
    }
    if (row.state === "passed" && row.finishedAt && now.getTime() - row.finishedAt.getTime() > STUCK_MERGE_MS) {
      const freed = await store.codeMergeQueueEntry.updateMany({ where: { id: row.id, state: "passed", finishedAt: row.finishedAt }, data: { finishedAt: null } });
      if (freed.count > 0) row.finishedAt = null;
    }
  }
  const rows = ctx.rows;
  const byId = new Map(rows.map((row) => [row.id, row]));
  const entries = rows.map(toEntry);
  const required = await client.requiredStatusContexts(ctx.baseRef).catch(() => null);

  const facts = new Map<string, EntryFacts>();
  for (const entry of inQueueOrder(entries)) {
    const pull = await client.getPull(entry.number).catch(() => undefined);
    if (pull === undefined) return 0; // the server didn't answer: decide nothing this tick
    const fact: EntryFacts = { pull: pull ? { state: pull.state, headSha: pull.headSha } : null };
    if (entry.state === "testing" && entry.testSha && entry.testStartedAt) {
      const statuses = await client.readStatuses(entry.testSha).catch(() => null);
      if (statuses === null) return 0;
      fact.checks = checksOutcome(statuses, required, entry.testStartedAt, now);
    }
    facts.set(entry.id, fact);
  }

  const actions = planQueue(entries, facts);
  for (const action of actions) await carryOut(ctx, action, byId);
  return actions.length;
}

async function carryOut(ctx: Parameters<typeof tickBranch>[0], action: QueueAction, byId: Map<string, Row>) {
  const { client, store, organizationId, repositoryId, repository } = ctx;
  const row = byId.get(action.id);
  if (!row) return;
  switch (action.kind) {
    case "remove": {
      const done = await store.codeMergeQueueEntry.updateMany({ where: { id: row.id, state: row.state }, data: { state: "removed", reason: action.reason, finishedAt: ctx.now } });
      if (done.count === 0) return;
      if (row.testBranch) await client.deleteBranch(row.testBranch).catch(() => undefined);
      if (action.reason !== "closed" && action.reason !== "merged_elsewhere") await client.addComment(row.number, `Taken out of the V19 merge queue: ${REMOVE_TEXT[action.reason]}.`).catch(() => undefined);
      await audit(organizationId, repositoryId, "forgejo.merge_queue_removed", `${repository}#${row.number} left the merge queue: ${REMOVE_TEXT[action.reason]}`, null, { number: row.number, reason: action.reason });
      return;
    }
    case "fail":
      await failEntry(ctx, row, action.reason, action.contexts ?? []);
      return;
    case "requeue":
      await resetToQueued(store, client, row);
      return;
    case "mark_passed":
      await store.codeMergeQueueEntry.updateMany({ where: { id: row.id, state: "testing" }, data: { state: "passed", reason: action.withoutChecks ? "no_checks" : null } });
      row.state = "passed";
      return;
    case "merge":
      await mergeEntry(ctx, row);
      return;
    case "start":
      await startTest(ctx, row, action.onEntryId ? byId.get(action.onEntryId) ?? null : null);
      return;
  }
}

async function failEntry(ctx: Parameters<typeof tickBranch>[0], row: Row, reason: FailReason, contexts: string[], extra = "") {
  const { client, store, organizationId, repositoryId, repository } = ctx;
  const done = await store.codeMergeQueueEntry.updateMany({ where: { id: row.id, state: { in: [...ACTIVE_STATES] } }, data: { state: "failed", reason, reasonContexts: contexts.slice(0, 20), finishedAt: ctx.now } });
  if (done.count === 0) return;
  row.state = "failed";
  if (row.testBranch && reason !== "checks_failed" && reason !== "checks_timed_out") await client.deleteBranch(row.testBranch).catch(() => undefined);
  const names = contexts.length ? ` (${contexts.slice(0, 5).map((c) => `\`${c}\``).join(", ")})` : "";
  const kept = row.testBranch && (reason === "checks_failed" || reason === "checks_timed_out") ? ` The combined change stays on \`${row.testBranch}\` until the pull request is added again, so you can look at what ran.` : "";
  await client.addComment(row.number, `Taken out of the V19 merge queue: ${FAIL_TEXT[reason]}${names}.${kept}${extra} Fix it and add it again.`).catch(() => undefined);
  await audit(organizationId, repositoryId, "forgejo.merge_queue_failed", `${repository}#${row.number} failed in the merge queue: ${FAIL_TEXT[reason]}`, null, { number: row.number, reason, contexts, testSha: row.testSha }, "error");
}

async function startTest(ctx: Parameters<typeof tickBranch>[0], row: Row, ahead: Row | null) {
  let on = ahead;
  const { client, store, now } = ctx;
  // The entry ahead merged earlier in this tick: its changes are on the base now, so build on the base.
  if (on?.state === "merged") on = null;
  if (on && (on.state !== "testing" && on.state !== "passed" || !on.testBranch)) return; // nothing to build on yet; next tick
  const onto = on?.testBranch ?? ctx.baseRef;
  // Claim the entry first so two ticks never build the same test.
  const claimed = await store.codeMergeQueueEntry.updateMany({ where: { id: row.id, state: "queued" }, data: { state: "testing", testStartedAt: now, testedOnEntryId: on?.id ?? null } });
  if (claimed.count === 0) return;
  const branch = queueBranchName(ctx.baseRef, row.number);
  await client.deleteBranch(branch).catch(() => undefined); // a test branch left from an earlier run
  // What the test is built on, as it is right now: the base must hold exactly these files when this merges.
  const ontoSha = await client.resolveRef(onto).catch(() => null);
  const built = await combine(client, branch, row, onto, ctx.baseRef, on !== null);
  if (built !== "ok") {
    await client.deleteBranch(branch).catch(() => undefined);
    if (built === "retry") await resetToQueued(store, client, { ...row, state: "testing", testBranch: null });
    else await failEntry(ctx, { ...row, testBranch: null, state: "testing" }, built, [], built === "merge_refused" ? " V19 isn't allowed to create its test branch on the server; give its token write access." : "");
    return;
  }
  const testSha = await client.resolveRef(branch).catch(() => null);
  const ontoTree = ontoSha ? await client.filesFingerprint(ontoSha).catch(() => null) : null;
  if (!testSha || !ontoTree) {
    await resetToQueued(store, client, { ...row, state: "testing", testBranch: branch });
    return;
  }
  await store.codeMergeQueueEntry.updateMany({ where: { id: row.id, state: "testing" }, data: { testBranch: branch, testSha, testedOnTree: ontoTree } });
  row.state = "testing";
  row.testBranch = branch;
  row.testSha = testSha;
  row.testedOnTree = ontoTree;
}

/**
 * Makes the test branch: the pull request's head with `onto` merged into it. The merge is done by the
 * server's own "update branch" on a short-lived helper pull request (closed straight away), because
 * the API has no plain "merge these two" call. Skipped when the head already holds `onto`.
 */
async function combine(client: ForgejoCodeClient, branch: string, row: Row, onto: string, baseRef: string, onQueue: boolean): Promise<"ok" | "conflicts" | "merge_refused" | "retry"> {
  const failure = (error: unknown) => {
    const code = forgejoErrorCode(error);
    return code === "forgejo_conflict" ? "conflicts" as const : code === "forgejo_write_denied" ? "merge_refused" as const : "retry" as const;
  };
  try {
    await client.createBranch(branch, row.headSha);
    // The server answers "update" on a branch that's already up to date with an error, so check first.
    const missing = await client.compare(branch, onto);
    if (!missing) return "retry";
    if (missing.totalCommits === 0) return "ok";
  } catch (error) {
    return failure(error);
  }
  let helper: number | null = null;
  try {
    const ahead = onQueue ? `\`${baseRef}\` and the pull requests ahead of it` : `\`${baseRef}\``;
    helper = (await client.createPull({ base: onto, head: branch, title: `V19 merge queue: testing #${row.number}`, body: `Helper for the V19 merge queue: brings #${row.number} together with ${ahead} on \`${branch}\` so the checks run on the combined change. V19 closes it straight away; nothing here is merged.` })).number;
    await client.updatePullBranch(helper);
    return "ok";
  } catch (error) {
    return failure(error);
  } finally {
    if (helper !== null) await client.closePull(helper).catch(() => undefined);
  }
}

async function mergeEntry(ctx: Parameters<typeof tickBranch>[0], row: Row) {
  const { client, store, organizationId, repositoryId, repository, now } = ctx;
  // The base must still hold exactly what this was tested on. Someone pushed to it or merged outside
  // the queue in the meantime: test again on the new base rather than merge an untested combination.
  const baseNow = await client.resolveRef(ctx.baseRef).catch(() => null);
  const baseNowTree = baseNow ? await client.filesFingerprint(baseNow).catch(() => null) : null;
  if (!baseNowTree) return; // the server didn't answer: next tick
  if (baseNowTree !== row.testedOnTree) {
    await resetToQueued(store, client, row);
    await requeueBehind(store, client, organizationId, repositoryId, row);
    return;
  }
  // Claim the merge: only one tick merges an entry.
  const claimed = await store.codeMergeQueueEntry.updateMany({ where: { id: row.id, state: "passed", finishedAt: null }, data: { finishedAt: now } });
  if (claimed.count === 0) return;
  const result = await mergePullFromV19({ organizationId, userId: row.queuedByUserId, userName: row.queuedByName, repository, number: row.number, style: row.style as MergeStyle, headSha: row.headSha, deleteBranch: row.deleteBranch, fetchImpl: ctx.fetchImpl }).catch(() => ({ ok: false as const, error: "forgejo_api_failed" as const }));
  if (!result.ok) {
    // Right after a merge the server is still working out whether the next pull request can merge and
    // refuses in the meantime; try again on the next few ticks before calling it refused. The merge
    // check saying no (an approval went stale) needs a person, so that fails at once.
    // A new push or a closed pull request is noticed on the next tick and taken out with that reason.
    if (result.error === "head_changed" || result.error === "pull_request_closed") {
      await store.codeMergeQueueEntry.updateMany({ where: { id: row.id }, data: { finishedAt: null } });
      return;
    }
    const attempts = (row.mergeAttempts ?? 0) + 1;
    const needsPerson = result.error === "merge_check_not_passing" || result.error === "unsigned_commits" || result.error === "merge_style_not_allowed" || result.error === "server_cannot_sign";
    if (!needsPerson && attempts < MAX_MERGE_ATTEMPTS) {
      await store.codeMergeQueueEntry.updateMany({ where: { id: row.id }, data: { finishedAt: null, mergeAttempts: attempts } });
      return;
    }
    await store.codeMergeQueueEntry.updateMany({ where: { id: row.id }, data: { finishedAt: null, mergeAttempts: attempts } });
    const reasons = "reasons" in result && result.reasons?.length ? ` (${result.reasons.join(", ")})` : "";
    await failEntry(ctx, row, "merge_refused", [], ` The server or V19's merge check said no${reasons}.`);
    return;
  }
  await store.codeMergeQueueEntry.updateMany({ where: { id: row.id }, data: { state: "merged", mergedSha: result.mergedSha, finishedAt: now } });
  row.state = "merged";
  if (row.testBranch) await client.deleteBranch(row.testBranch).catch(() => undefined);
  await client.addComment(row.number, `Merged by the V19 merge queue after the checks passed on \`${ctx.baseRef}\` together with the pull requests ahead of it${row.reason === "no_checks" ? " (no checks reported on the combined change, so only a clean merge was proven)" : ""}. Added by **${row.queuedByName}**.`).catch(() => undefined);
  await audit(organizationId, repositoryId, "forgejo.merge_queue_merged", `${repository}#${row.number} merged by the merge queue`, row.queuedByUserId, { number: row.number, headSha: row.headSha, testSha: row.testSha, withoutChecks: row.reason === "no_checks" });

  // The tests behind were built on this entry's test branch. If the base now holds exactly the files
  // that test held, they stay valid; otherwise (the server merged differently) rebuild them.
  const [baseSha, testTree] = await Promise.all([client.resolveRef(ctx.baseRef).catch(() => null), row.testSha ? client.filesFingerprint(row.testSha).catch(() => null) : Promise.resolve(null)]);
  const baseTree = baseSha ? await client.filesFingerprint(baseSha).catch(() => null) : null;
  if (!baseTree || !testTree || baseTree !== testTree) await requeueBehind(store, client, organizationId, repositoryId, row);
}

function isMissingTable(error: unknown): boolean {
  return typeof error === "object" && error !== null && (error as { code?: string }).code === "P2021";
}

function isUniqueViolation(error: unknown): boolean {
  return typeof error === "object" && error !== null && (error as { code?: string }).code === "P2002";
}
