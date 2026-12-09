import { beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));

const m = vi.hoisted(() => ({
  merge: vi.fn(),
  verdict: vi.fn(),
  audit: vi.fn(async () => undefined),
}));
vi.mock("@/lib/db", () => ({ prisma: {} }));
vi.mock("@/lib/releaseops/auditEventResponder", () => ({ appendAuditEvent: m.audit }));
vi.mock("../forgejoCode", () => ({ mergePullFromV19: m.merge, openCodeRepository: vi.fn(), pullVerdict: m.verdict, loadHistory: vi.fn() }));

import { AUTO_MERGE_MAX_MS, autoMergeEnding, daysLeft, decideWaiting, waitingLine, type WaitingFacts } from "../autoMerge";
import { tickWaiting, type QueueDb } from "../mergeQueueServer";
import type { ForgejoCodeClient } from "../forgejoCodeClient";

const T0 = new Date("2026-12-09T10:00:00Z");
const sha = (c: string) => c.repeat(40);
const entry = { headSha: sha("1"), enqueuedAt: T0, viaQueue: false };
const openPull = { state: "open" as const, headSha: sha("1"), draft: false, mergeable: true };
const passing = { state: "success" as const, reasons: [] };

describe("decideWaiting", () => {
  const at = (minutes: number) => new Date(T0.getTime() + minutes * 60_000);
  it("merges only when the merge check passes, there is no conflict and it isn't a draft", () => {
    expect(decideWaiting(entry, { pull: openPull, verdict: passing }, at(1))).toEqual({ kind: "merge" });
    expect(decideWaiting({ ...entry, viaQueue: true }, { pull: openPull, verdict: passing }, at(1))).toEqual({ kind: "join_queue" });
  });
  it("waits on whatever the merge check names, and on conflicts and drafts", () => {
    expect(decideWaiting(entry, { pull: openPull, verdict: { state: "pending", reasons: ["needs 1 approval"] } }, at(1))).toEqual({ kind: "wait", waitingOn: ["needs 1 approval"] });
    const both = decideWaiting(entry, { pull: { ...openPull, draft: true, mergeable: false }, verdict: passing }, at(1));
    expect(both).toEqual({ kind: "wait", waitingOn: ["it's still a draft", "it conflicts with the target branch"] });
    expect(decideWaiting(entry, { pull: openPull, verdict: { state: "failure", reasons: [] } }, at(1))).toEqual({ kind: "wait", waitingOn: ["the merge check hasn't passed"] });
  });
  it("never merges when the merge check couldn't be worked out", () => {
    expect(decideWaiting(entry, { pull: openPull, verdict: null }, at(1))).toEqual({ kind: "wait", waitingOn: ["V19 couldn't check it this time"] });
  });
  it("switches off on close, merge elsewhere, a new push and after two weeks", () => {
    const facts = (pull: WaitingFacts["pull"]): WaitingFacts => ({ pull, verdict: passing });
    expect(decideWaiting(entry, facts(null), at(1))).toEqual({ kind: "off", reason: "closed" });
    expect(decideWaiting(entry, facts({ ...openPull, state: "closed" }), at(1))).toEqual({ kind: "off", reason: "closed" });
    expect(decideWaiting(entry, facts({ ...openPull, state: "merged" }), at(1))).toEqual({ kind: "off", reason: "merged_elsewhere" });
    expect(decideWaiting(entry, facts({ ...openPull, headSha: sha("2") }), at(1))).toEqual({ kind: "off", reason: "new_commits" });
    expect(decideWaiting(entry, facts(openPull), new Date(T0.getTime() + AUTO_MERGE_MAX_MS))).toEqual({ kind: "off", reason: "expired" });
  });
  it("a new push wins over a passing check", () => {
    expect(decideWaiting(entry, { pull: { ...openPull, headSha: sha("9") }, verdict: passing }, at(1)).kind).toBe("off");
  });
});

describe("wording", () => {
  it("says what it waits on and what happens next", () => {
    expect(waitingLine(entry, ["needs 1 approval", "ci/test pending", "code owners"])).toBe("Waiting on: needs 1 approval; ci/test pending (and 1 more). V19 merges it as soon as that's done.");
    expect(waitingLine({ ...entry, viaQueue: true }, [])).toBe("V19 adds it to the merge queue on the next check, within a minute.");
    expect(daysLeft(entry, new Date(T0.getTime() + 36 * 3600_000))).toBe(13);
    expect(daysLeft(entry, new Date(T0.getTime() + AUTO_MERGE_MAX_MS * 2))).toBe(0);
  });
  it("names how it ended only for its own records", () => {
    expect(autoMergeEnding("auto:new_commits")).toBe("was switched off: new commits were pushed (switch it on again once they're reviewed)");
    expect(autoMergeEnding("auto:merged")).toBe("merged it once it was ready");
    expect(autoMergeEnding("auto:by_person")).toBe("was switched off by a person");
    expect(autoMergeEnding("checks_failed")).toBeNull();
    expect(autoMergeEnding(null)).toBeNull();
  });
});

type Row = Parameters<typeof tickWaiting>[0]["row"];
function row(over: Partial<Row> = {}): Row {
  return {
    id: "w1", organizationId: "org1", repositoryId: "repo1", baseRef: "main", number: 7, title: "PR 7", headSha: sha("1"), style: "squash", deleteBranch: true,
    state: "waiting", testBranch: null, testSha: null, testedOnEntryId: null, testedOnTree: null, testStartedAt: null, reason: null, reasonContexts: [],
    queuedByUserId: "u1", queuedByName: "Dana", mergedSha: null, mergeAttempts: 0, enqueuedAt: T0, finishedAt: null, updatedAt: T0, ...over,
  };
}
function memoryDb(rows: Row[], opts: { uniqueClash?: boolean } = {}): QueueDb & { rows: Row[] } {
  const matches = (r: Row, where: Record<string, unknown>) => Object.entries(where).every(([key, want]) => {
    const have = (r as unknown as Record<string, unknown>)[key];
    if (want && typeof want === "object" && "in" in (want as object)) return ((want as { in: unknown[] }).in).includes(have);
    return have === want;
  });
  return {
    rows,
    codeMergeQueueEntry: {
      findMany: async (args) => rows.filter((r) => matches(r, (args as { where: Record<string, unknown> }).where)),
      findFirst: async (args) => rows.find((r) => matches(r, (args as { where: Record<string, unknown> }).where)) ?? null,
      create: async () => { throw new Error("not used"); },
      updateMany: async (args) => {
        const { where, data } = args as { where: Record<string, unknown>; data: Partial<Row> };
        if (opts.uniqueClash && data.state === "queued") throw Object.assign(new Error("unique"), { code: "P2002" });
        const hit = rows.filter((r) => matches(r, where));
        for (const r of hit) Object.assign(r, data);
        return { count: hit.length };
      },
    },
  };
}
function setup(pull: unknown, rows: Row[] = [row()], opts: { uniqueClash?: boolean } = {}) {
  const db = memoryDb(rows, opts);
  const client = { getPull: vi.fn(async () => pull), addComment: vi.fn(async () => undefined) };
  const opened = { ok: true, client: client as unknown as ForgejoCodeClient, credential: {}, registered: { id: "repo1", owner: "acme", name: "api" } } as unknown as Parameters<typeof tickWaiting>[0]["opened"];
  const run = (now = new Date(T0.getTime() + 60_000)) => tickWaiting({ organizationId: "org1", repositoryId: "repo1", repository: "acme/api", opened, row: db.rows[0]!, now, store: db });
  return { db, client, run };
}

beforeEach(() => { m.merge.mockReset(); m.verdict.mockReset(); m.audit.mockClear(); });

describe("tickWaiting", () => {
  const pull = { number: 7, state: "open", headSha: sha("1"), draft: false, mergeable: true, baseRef: "main" };

  it("merges as the person who switched it on, on the exact head, once the merge check passes", async () => {
    m.verdict.mockResolvedValue({ state: "success", reasons: [] });
    m.merge.mockResolvedValue({ ok: true, mergedSha: sha("m") });
    const { db, client, run } = setup(pull);
    await run();
    expect(m.merge).toHaveBeenCalledWith(expect.objectContaining({ userId: "u1", userName: "Dana", number: 7, headSha: sha("1"), style: "squash", deleteBranch: true }));
    expect(db.rows[0]).toMatchObject({ state: "merged", mergedSha: sha("m"), reason: "auto:merged" });
    expect(client.addComment).toHaveBeenCalledWith(7, expect.stringContaining("Merged when ready"));
    expect(m.audit).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ kind: "forgejo.auto_merge_merged" }));
  });

  it("keeps waiting and records what it waits on, without merging", async () => {
    m.verdict.mockResolvedValue({ state: "pending", reasons: ["needs 1 approval"] });
    const { db, run } = setup(pull);
    await run();
    expect(m.merge).not.toHaveBeenCalled();
    expect(db.rows[0]).toMatchObject({ state: "waiting", reasonContexts: ["needs 1 approval"] });
  });

  it("waits when the merge check can't be read", async () => {
    m.verdict.mockRejectedValue(new Error("down"));
    const { db, run } = setup(pull);
    await run();
    expect(m.merge).not.toHaveBeenCalled();
    expect(db.rows[0]!.state).toBe("waiting");
  });

  it("decides nothing when the server doesn't answer", async () => {
    const { db, client, run } = setup(pull);
    client.getPull.mockRejectedValueOnce(new Error("timeout"));
    expect(await run()).toBe(0);
    expect(db.rows[0]!.state).toBe("waiting");
    expect(m.verdict).not.toHaveBeenCalled();
  });

  it("switches off with a comment when new commits are pushed, without asking the merge check", async () => {
    const { db, client, run } = setup({ ...pull, headSha: sha("2") });
    await run();
    expect(m.verdict).not.toHaveBeenCalled();
    expect(db.rows[0]).toMatchObject({ state: "removed", reason: "auto:new_commits" });
    expect(client.addComment).toHaveBeenCalledWith(7, expect.stringContaining("new commits were pushed"));
  });

  it("switches off quietly when the pull request was merged another way", async () => {
    const { db, client, run } = setup({ ...pull, state: "merged" });
    await run();
    expect(db.rows[0]).toMatchObject({ state: "removed", reason: "auto:merged_elsewhere" });
    expect(client.addComment).not.toHaveBeenCalled();
  });

  it("joins the merge queue when chosen, at the back of the line", async () => {
    m.verdict.mockResolvedValue({ state: "success", reasons: [] });
    const { db, run } = setup(pull, [row({ reason: "via_queue" })]);
    const now = new Date(T0.getTime() + 5 * 60_000);
    await run(now);
    expect(m.merge).not.toHaveBeenCalled();
    expect(db.rows[0]).toMatchObject({ state: "queued", reason: null, enqueuedAt: now });
  });

  it("switches off when the pull request is already in the queue some other way", async () => {
    m.verdict.mockResolvedValue({ state: "success", reasons: [] });
    const { db, run } = setup(pull, [row({ reason: "via_queue" })], { uniqueClash: true });
    await run();
    expect(db.rows[0]).toMatchObject({ state: "removed", reason: "auto:joined_queue" });
  });

  it("goes back to waiting when the merge check changes its mind at merge time", async () => {
    m.verdict.mockResolvedValue({ state: "success", reasons: [] });
    m.merge.mockResolvedValue({ ok: false, error: "merge_check_not_passing", reasons: ["approval went stale"] });
    const { db, run } = setup(pull);
    await run();
    expect(db.rows[0]).toMatchObject({ state: "waiting", finishedAt: null, reasonContexts: ["approval went stale"] });
  });

  it("retries a refused merge a few times, then switches off with the reason", async () => {
    m.verdict.mockResolvedValue({ state: "success", reasons: [] });
    m.merge.mockResolvedValue({ ok: false, error: "forgejo_api_failed" });
    const { db, client, run } = setup(pull);
    await run();
    await run();
    expect(db.rows[0]).toMatchObject({ state: "waiting", mergeAttempts: 2 });
    await run();
    expect(db.rows[0]).toMatchObject({ state: "failed", reason: "auto:merge_refused" });
    expect(client.addComment).toHaveBeenCalledWith(7, expect.stringContaining("the merge was refused"));
  });

  it("switches off at once when the history rules refuse it", async () => {
    m.verdict.mockResolvedValue({ state: "success", reasons: [] });
    m.merge.mockResolvedValue({ ok: false, error: "unsigned_commits", reasons: ["abc1234 isn't signed"] });
    const { db, run } = setup(pull);
    await run();
    expect(db.rows[0]).toMatchObject({ state: "failed", reason: "auto:merge_refused" });
  });
});
