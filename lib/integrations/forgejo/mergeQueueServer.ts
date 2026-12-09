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
import { AUTO_PREFIX, decideWaiting, MAX_AUTO_MERGE_ATTEMPTS, MAX_WAITING_PER_WORKSPACE, OFF_TEXT, VIA_QUEUE, type OffReason } from "./autoMerge";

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
    // The queue itself tests it on top of the latest target, so "up to date before merging" doesn't hold it back here.
    const verdict = await pullVerdict(input.organizationId, opened, pull, input.fetchImpl, { joiningQueue: true });
    if (verdict.state !== "success") return { ok: false, error: "merge_check_not_passing", reasons: verdict.reasons };
    const refusal = historyRefusal((await loadHistory(client, pull)).verdict, input.style);
    if (refusal) return { ok: false, error: refusal.error, reasons: refusal.reasons };

    const existing = await store.codeMergeQueueEntry.findFirst({ where: { organizationId: input.organizationId, repositoryId: registered.id, number: pull.number, state: { in: [...ACTIVE_STATES] } } });
    if (existing) return { ok: false, error: "already_queued" };
    // Added by hand while set to merge when ready: the queue takes over, so merge when ready goes off.
    await store.codeMergeQueueEntry.updateMany({ where: { organizationId: input.organizationId, repositoryId: registered.id, number: pull.number, state: "waiting" }, data: { state: "removed", reason: `${AUTO_PREFIX}joined_queue`, finishedAt: new Date() } });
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
  style: string;
  reason: string | null;
  reasonContexts: string[];
  finishedAt: Date | null;
  mergedSha: string | null;
}

export interface QueueView {
  /** Active entries, first added first. */
  active: QueueViewEntry[];
  /** Pull requests set to merge when ready (state "waiting"); `reasonContexts` holds what each waits on. */
  waiting: QueueViewEntry[];
  /** The last ten that left the queue, newest first. */
  recent: QueueViewEntry[];
  /** The last ten pull requests whose merge when ready ended without joining the queue, newest first (`reason` is `auto:<how>`). */
  autoRecent: QueueViewEntry[];
}

function toViewEntry(row: Row): QueueViewEntry {
  return { ...toEntry(row), baseRef: row.baseRef, title: row.title, queuedByName: row.queuedByName, style: row.style, reason: row.reason, reasonContexts: row.reasonContexts, finishedAt: row.finishedAt, mergedSha: row.mergedSha };
}

/** The queue of one repository. Null when it can't be read (for example before the migration ran). */
export async function readQueue(organizationId: string, repositoryId: string, database: QueueDb = db()): Promise<QueueView | null> {
  try {
    const active = await database.codeMergeQueueEntry.findMany({ where: { organizationId, repositoryId, state: { in: [...ACTIVE_STATES] } }, orderBy: [{ enqueuedAt: "asc" }, { number: "asc" }], take: 100 });
    const waiting = await database.codeMergeQueueEntry.findMany({ where: { organizationId, repositoryId, state: "waiting" }, orderBy: [{ enqueuedAt: "asc" }, { number: "asc" }], take: 100 });
    const ended = { organizationId, repositoryId, state: { in: ["merged", "failed", "removed"] } };
    const recent = await database.codeMergeQueueEntry.findMany({ where: { ...ended, OR: [{ reason: null }, { NOT: { reason: { startsWith: AUTO_PREFIX } } }] }, orderBy: { finishedAt: "desc" }, take: 10 });
    const autoRecent = await database.codeMergeQueueEntry.findMany({ where: { ...ended, reason: { startsWith: AUTO_PREFIX } }, orderBy: { finishedAt: "desc" }, take: 10 });
    return { active: active.map(toViewEntry), waiting: waiting.map(toViewEntry), recent: recent.map(toViewEntry), autoRecent: autoRecent.map(toViewEntry) };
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
  const rows = await store.codeMergeQueueEntry.findMany({ where: { organizationId, state: { in: [...ACTIVE_STATES, "waiting"] } }, take: 500 });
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
  const now = opts.now ?? new Date();
  // Merge when ready first: one that becomes ready and joins the queue is tested on this same run.
  for (const row of rows.filter((candidate) => candidate.state === "waiting")) {
    count += await tickWaiting({ organizationId, repositoryId, repository, opened, row, now, store: opts.database, fetchImpl: opts.fetchImpl }).catch(() => 0);
  }
  const queued = rows.filter((row) => row.state !== "waiting");
  for (const baseRef of [...new Set(queued.map((row) => row.baseRef))]) {
    count += await tickBranch({ organizationId, repositoryId, repository, client: opened.client, rows: queued.filter((row) => row.baseRef === baseRef), baseRef, now, store: opts.database, fetchImpl: opts.fetchImpl });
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

export type AutoMergeError = EnqueueError | "auto_merge_on" | "too_many_waiting" | "not_waiting";

/**
 * Merge when ready: switched on by a person who may merge, for the commit they are looking at. V19
 * looks again every minute and merges it as them once the merge check passes on that exact commit (or
 * adds it to the merge queue, when they chose so). Refused when the pull request is closed, the head
 * moved, the chosen merge style isn't allowed, or it's already queued or waiting.
 */
export async function enableAutoMerge(input: {
  organizationId: string;
  userId: string;
  userName: string;
  repository: string;
  number: number;
  headSha: string;
  style: MergeStyle;
  deleteBranch: boolean;
  viaQueue: boolean;
  fetchImpl?: typeof fetch;
  database?: QueueDb;
}): Promise<{ ok: true; id: string } | { ok: false; error: AutoMergeError; reasons?: string[] }> {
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
    // A merge style the repository doesn't allow, or unsigned commits into a signed branch, won't
    // fix itself by waiting: say so now rather than two weeks later.
    const refusal = historyRefusal((await loadHistory(client, pull)).verdict, input.style);
    if (refusal) return { ok: false, error: refusal.error, reasons: refusal.reasons };
    const existing = await store.codeMergeQueueEntry.findFirst({ where: { organizationId: input.organizationId, repositoryId: registered.id, number: pull.number, state: { in: [...ACTIVE_STATES, "waiting"] } } });
    if (existing) return { ok: false, error: existing.state === "waiting" ? "auto_merge_on" : "already_queued" };
    const waiting = await store.codeMergeQueueEntry.findMany({ where: { organizationId: input.organizationId, state: "waiting" }, select: { id: true }, take: MAX_WAITING_PER_WORKSPACE + 1 });
    if (waiting.length >= MAX_WAITING_PER_WORKSPACE) return { ok: false, error: "too_many_waiting" };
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
        state: "waiting",
        reason: input.viaQueue ? VIA_QUEUE : null,
        queuedByUserId: input.userId,
        queuedByName: input.userName.slice(0, 120),
      },
    });
    const then = input.viaQueue ? "adds it to the merge queue" : `merges it (${input.style})`;
    await client.addComment(pull.number, `**${input.userName}** switched on merge when ready. Once V19's merge check passes on \`${pull.headSha.slice(0, 7)}\`, V19 ${then} as ${input.userName}. A new push switches it off.`).catch(() => undefined);
    await audit(input.organizationId, registered.id, "forgejo.auto_merge_on", `${input.repository}#${pull.number} set to merge when ready`, input.userId, { number: pull.number, headSha: pull.headSha, style: input.style, viaQueue: input.viaQueue });
    return { ok: true, id: row.id };
  } catch (error) {
    if (isMissingTable(error)) return { ok: false, error: "migration_pending" };
    return { ok: false, error: forgejoErrorCode(error) };
  }
}

/** Switches merge when ready off (any person who may merge). */
export async function disableAutoMerge(input: {
  organizationId: string;
  userId: string;
  userName: string;
  repository: string;
  number: number;
  fetchImpl?: typeof fetch;
  database?: QueueDb;
}): Promise<{ ok: true } | { ok: false; error: AutoMergeError }> {
  const [owner, name] = input.repository.split("/");
  const opened = await openCodeRepository(input.organizationId, owner ?? "", name ?? "", input.fetchImpl);
  if (!opened.ok) return opened;
  const { client, registered } = opened;
  const store = input.database ?? db();
  try {
    const done = await store.codeMergeQueueEntry.updateMany({ where: { organizationId: input.organizationId, repositoryId: registered.id, number: input.number, state: "waiting" }, data: { state: "removed", reason: `${AUTO_PREFIX}by_person`, finishedAt: new Date() } });
    if (done.count === 0) return { ok: false, error: "not_waiting" };
    await client.addComment(input.number, `Merge when ready switched off by **${input.userName}**.`).catch(() => undefined);
    await audit(input.organizationId, registered.id, "forgejo.auto_merge_off", `${input.repository}#${input.number}: merge when ready switched off`, input.userId, { number: input.number, reason: "by_person" });
    return { ok: true };
  } catch (error) {
    if (isMissingTable(error)) return { ok: false, error: "migration_pending" };
    return { ok: false, error: forgejoErrorCode(error) };
  }
}

/** One look at one pull request set to merge when ready. Exported for tests. */
export async function tickWaiting(ctx: {
  organizationId: string;
  repositoryId: string;
  repository: string;
  opened: Extract<Awaited<ReturnType<typeof openCodeRepository>>, { ok: true }>;
  row: Row;
  now: Date;
  store: QueueDb;
  fetchImpl?: typeof fetch;
  /** Tests pass the verdict reader; by default V19's merge check. */
  verdictOf?: typeof pullVerdict;
  /** Tests pass the merge; by default mergePullFromV19. */
  merge?: typeof mergePullFromV19;
}): Promise<number> {
  const { opened, row, store, now, organizationId, repositoryId, repository } = ctx;
  const client = opened.client;
  const pull = await client.getPull(row.number).catch(() => undefined);
  if (pull === undefined) return 0; // the server didn't answer: decide nothing this time
  const sameOpenHead = pull && pull.state === "open" && pull.headSha === row.headSha;
  const verdict = sameOpenHead
    ? await (ctx.verdictOf ?? pullVerdict)(organizationId, opened, pull, ctx.fetchImpl).then((v) => ({ state: v.state, reasons: v.reasons }), () => null)
    : null;
  const decision = decideWaiting(
    { headSha: row.headSha, enqueuedAt: row.enqueuedAt, viaQueue: row.reason === VIA_QUEUE },
    { pull: pull ? { state: pull.state, headSha: pull.headSha, draft: Boolean(pull.draft), mergeable: pull.mergeable ?? null } : null, verdict },
    now,
  );
  switch (decision.kind) {
    case "off":
      await switchOff(ctx, decision.reason);
      return 1;
    case "wait": {
      const same = decision.waitingOn.length === row.reasonContexts.length && decision.waitingOn.every((item, i) => item === row.reasonContexts[i]);
      if (!same) await store.codeMergeQueueEntry.updateMany({ where: { id: row.id, state: "waiting" }, data: { reasonContexts: decision.waitingOn } });
      return 0;
    }
    case "join_queue": {
      try {
        const done = await store.codeMergeQueueEntry.updateMany({ where: { id: row.id, state: "waiting" }, data: { state: "queued", enqueuedAt: now, reason: null, reasonContexts: [] } });
        if (done.count === 0) return 0;
      } catch (error) {
        if (isUniqueViolation(error)) { await switchOff(ctx, "merged_elsewhere", "joined_queue"); return 1; }
        throw error;
      }
      row.state = "queued";
      row.enqueuedAt = now;
      row.reason = null;
      await client.addComment(row.number, `Ready: V19's merge check passed, so merge when ready added it to the merge queue for \`${row.baseRef}\` (switched on by **${row.queuedByName}**).`).catch(() => undefined);
      await audit(organizationId, repositoryId, "forgejo.merge_queue_added", `${repository}#${row.number} added to the merge queue when ready`, row.queuedByUserId, { number: row.number, headSha: row.headSha, baseRef: row.baseRef, style: row.style, byAutoMerge: true });
      return 1;
    }
    case "merge": {
      // Claim it: only one run merges a waiting pull request.
      const claimed = await store.codeMergeQueueEntry.updateMany({ where: { id: row.id, state: "waiting", finishedAt: null }, data: { finishedAt: now } });
      if (claimed.count === 0) return 0;
      const result = await (ctx.merge ?? mergePullFromV19)({ organizationId, userId: row.queuedByUserId, userName: row.queuedByName, repository, number: row.number, style: row.style as MergeStyle, headSha: row.headSha, deleteBranch: row.deleteBranch, fetchImpl: ctx.fetchImpl }).catch(() => ({ ok: false as const, error: "forgejo_api_failed" as const }));
      if (result.ok) {
        await store.codeMergeQueueEntry.updateMany({ where: { id: row.id }, data: { state: "merged", reason: `${AUTO_PREFIX}merged`, mergedSha: result.mergedSha, finishedAt: now, reasonContexts: [] } });
        row.state = "merged";
        await client.addComment(row.number, `Merged when ready: V19's merge check passed on \`${row.headSha.slice(0, 7)}\`. Switched on by **${row.queuedByName}**.`).catch(() => undefined);
        await audit(organizationId, repositoryId, "forgejo.auto_merge_merged", `${repository}#${row.number} merged when ready`, row.queuedByUserId, { number: row.number, headSha: row.headSha, mergedSha: result.mergedSha, style: row.style });
        return 1;
      }
      // A push or a close in the meantime is noticed on the next look.
      if (result.error === "head_changed" || result.error === "pull_request_closed") {
        await store.codeMergeQueueEntry.updateMany({ where: { id: row.id }, data: { finishedAt: null } });
        return 0;
      }
      // The merge check changing its mind (an approval went stale) just means waiting again.
      if (result.error === "merge_check_not_passing") {
        await store.codeMergeQueueEntry.updateMany({ where: { id: row.id }, data: { finishedAt: null, reasonContexts: ("reasons" in result && result.reasons?.length ? result.reasons : ["the merge check hasn't passed"]).slice(0, 20) } });
        return 0;
      }
      const attempts = (row.mergeAttempts ?? 0) + 1;
      const needsPerson = result.error === "unsigned_commits" || result.error === "merge_style_not_allowed" || result.error === "server_cannot_sign" || result.error === "has_conflicts";
      await store.codeMergeQueueEntry.updateMany({ where: { id: row.id }, data: { finishedAt: null, mergeAttempts: attempts } });
      row.mergeAttempts = attempts;
      if (!needsPerson && attempts < MAX_AUTO_MERGE_ATTEMPTS) return 0;
      const reasons = "reasons" in result && result.reasons?.length ? ` (${result.reasons.join(", ")})` : ` (${result.error})`;
      await switchOff(ctx, "merge_refused", undefined, reasons);
      return 1;
    }
  }
}

async function switchOff(ctx: Parameters<typeof tickWaiting>[0], reason: OffReason, stored?: string, detail = "") {
  const { store, row, now, opened, organizationId, repositoryId, repository } = ctx;
  const done = await store.codeMergeQueueEntry.updateMany({ where: { id: row.id, state: "waiting" }, data: { state: reason === "merge_refused" ? "failed" : "removed", reason: `${AUTO_PREFIX}${stored ?? reason}`, finishedAt: now } });
  if (done.count === 0) return;
  row.state = reason === "merge_refused" ? "failed" : "removed";
  if (reason !== "closed" && reason !== "merged_elsewhere") await opened.client.addComment(row.number, `Merge when ready switched off: ${OFF_TEXT[reason]}${detail}.`).catch(() => undefined);
  await audit(organizationId, repositoryId, "forgejo.auto_merge_off", `${repository}#${row.number}: merge when ready switched off, ${OFF_TEXT[reason]}`, null, { number: row.number, reason }, reason === "merge_refused" ? "error" : "ok");
}

function isMissingTable(error: unknown): boolean {
  return typeof error === "object" && error !== null && (error as { code?: string }).code === "P2021";
}

function isUniqueViolation(error: unknown): boolean {
  return typeof error === "object" && error !== null && (error as { code?: string }).code === "P2002";
}
