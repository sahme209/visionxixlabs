import { beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));

const m = vi.hoisted(() => ({
  merge: vi.fn(),
  audit: vi.fn(async () => undefined),
}));
vi.mock("@/lib/db", () => ({ prisma: {} }));
vi.mock("@/lib/releaseops/auditEventResponder", () => ({ appendAuditEvent: m.audit }));
vi.mock("../forgejoCode", () => ({ mergePullFromV19: m.merge, openCodeRepository: vi.fn(), pullVerdict: vi.fn(), loadHistory: vi.fn() }));

import { tickBranch, type QueueDb } from "../mergeQueueServer";
import type { ForgejoCodeClient } from "../forgejoCodeClient";

const T0 = new Date("2026-12-09T10:00:00Z");
const sha = (c: string) => c.repeat(40);
type Row = Parameters<typeof tickBranch>[0]["rows"][number];

function row(number: number, over: Partial<Row> = {}): Row {
  return {
    id: `e${number}`, organizationId: "org1", repositoryId: "repo1", baseRef: "main", number, title: `PR ${number}`, headSha: sha(String(number)), style: "merge", deleteBranch: false,
    state: "queued", testBranch: null, testSha: null, testedOnEntryId: null, testedOnTree: null, testStartedAt: null, reason: null, reasonContexts: [],
    queuedByUserId: "u1", queuedByName: "Dana", mergedSha: null, mergeAttempts: 0, enqueuedAt: new Date(T0.getTime() + number * 1000), finishedAt: null, updatedAt: T0, ...over,
  };
}

/** In-memory stand-in for the table: enough of Prisma's where clauses for the queue. */
function memoryDb(rows: Row[]): QueueDb & { rows: Row[] } {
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
      create: async (args) => { const r = row(0, (args as { data: Partial<Row> }).data); rows.push(r); return r; },
      updateMany: async (args) => {
        const { where, data } = args as { where: Record<string, unknown>; data: Partial<Row> };
        const hit = rows.filter((r) => matches(r, where));
        for (const r of hit) Object.assign(r, data);
        return { count: hit.length };
      },
    },
  };
}

function fakeClient(over: Partial<Record<keyof ForgejoCodeClient, unknown>> = {}) {
  const pulls = new Map<number, { state: string; headSha: string } | null>();
  const refs = new Map<string, string>([["main", sha("a")]]);
  const trees = new Map<string, string>([[sha("a"), "tree-main"]]);
  const client = {
    getPull: vi.fn(async (n: number) => (pulls.has(n) ? pulls.get(n) : { state: "open", headSha: sha(String(n)) })),
    readStatuses: vi.fn(async () => [] as Array<{ context: string; state: string }>),
    requiredStatusContexts: vi.fn(async () => ["ci/test"]),
    resolveRef: vi.fn(async (ref: string) => refs.get(ref) ?? null),
    filesFingerprint: vi.fn(async (s: string) => trees.get(s) ?? null),
    createBranch: vi.fn(async (name: string) => { refs.set(name, sha("c")); trees.set(sha("c"), "tree-test"); }),
    compare: vi.fn(async () => ({ totalCommits: 1, commits: [] })),
    createPull: vi.fn(async () => ({ number: 900 })),
    updatePullBranch: vi.fn(async () => undefined),
    closePull: vi.fn(async () => undefined),
    deleteBranch: vi.fn(async () => undefined),
    addComment: vi.fn(async () => undefined),
    ...over,
  };
  return { client: client as unknown as ForgejoCodeClient, raw: client, pulls, refs, trees };
}

const ctx = (db: ReturnType<typeof memoryDb>, client: ForgejoCodeClient, now = T0) => ({
  organizationId: "org1", repositoryId: "repo1", repository: "acme/api", client, rows: db.rows.filter((r) => ["queued", "testing", "passed"].includes(r.state)).map((r) => ({ ...r })), baseRef: "main", now, store: db,
});

beforeEach(() => { m.merge.mockReset(); m.audit.mockClear(); });

describe("tickBranch", () => {
  it("builds the first test branch from the pull request's head and merges the base into it, then closes the helper", async () => {
    const db = memoryDb([row(1)]);
    const { client, raw } = fakeClient();
    await tickBranch(ctx(db, client));
    expect(raw.createBranch).toHaveBeenCalledWith("v19-queue/main/pr-1", sha("1"));
    expect(raw.createPull).toHaveBeenCalledWith(expect.objectContaining({ base: "main", head: "v19-queue/main/pr-1" }));
    expect(raw.updatePullBranch).toHaveBeenCalledWith(900);
    expect(raw.closePull).toHaveBeenCalledWith(900);
    expect(db.rows[0]).toMatchObject({ state: "testing", testBranch: "v19-queue/main/pr-1", testSha: sha("c"), testedOnTree: "tree-main", testedOnEntryId: null });
  });

  it("fails an entry whose combination conflicts, saying so on the pull request", async () => {
    const db = memoryDb([row(1)]);
    const conflict = Object.assign(new Error("forgejo_conflict"), { code: "forgejo_conflict" });
    const { client, raw } = fakeClient({ updatePullBranch: vi.fn(async () => { throw conflict; }) });
    await tickBranch(ctx(db, client));
    expect(db.rows[0]).toMatchObject({ state: "failed", reason: "conflicts" });
    expect(raw.closePull).toHaveBeenCalledWith(900);
    expect(raw.addComment).toHaveBeenCalledWith(1, expect.stringContaining("Taken out of the V19 merge queue"));
  });

  it("merges the head once its checks pass, as the person who queued it, when the base still holds what was tested", async () => {
    const db = memoryDb([row(1, { state: "testing", testBranch: "v19-queue/main/pr-1", testSha: sha("c"), testedOnTree: "tree-main", testStartedAt: T0 })]);
    const { client, raw, refs, trees } = fakeClient({ readStatuses: vi.fn(async () => [{ context: "ci/test", state: "success" }]) });
    trees.set(sha("c"), "tree-test");
    m.merge.mockImplementation(async () => { refs.set("main", sha("d")); trees.set(sha("d"), "tree-test"); return { ok: true, mergedSha: sha("d"), environments: [], restacked: [], restackSummary: "", branchDeleted: false }; });
    await tickBranch(ctx(db, client));
    expect(m.merge).toHaveBeenCalledWith(expect.objectContaining({ userId: "u1", userName: "Dana", number: 1, headSha: sha("1"), style: "merge" }));
    expect(db.rows[0]).toMatchObject({ state: "merged", mergedSha: sha("d") });
    expect(raw.deleteBranch).toHaveBeenCalledWith("v19-queue/main/pr-1");
  });

  it("doesn't merge when someone changed the base after the test started: it tests again", async () => {
    const db = memoryDb([row(1, { state: "passed", testBranch: "v19-queue/main/pr-1", testSha: sha("c"), testedOnTree: "tree-old", testStartedAt: T0 })]);
    const { client } = fakeClient();
    await tickBranch(ctx(db, client));
    expect(m.merge).not.toHaveBeenCalled();
    expect(db.rows[0]).toMatchObject({ state: "queued", testBranch: null, testedOnTree: null });
  });

  it("puts a refused merge back as failed, with the server's reasons", async () => {
    const db = memoryDb([row(1, { state: "passed", testBranch: "v19-queue/main/pr-1", testSha: sha("c"), testedOnTree: "tree-main", testStartedAt: T0 })]);
    const { client, raw } = fakeClient();
    m.merge.mockResolvedValue({ ok: false, error: "merge_check_not_passing", reasons: ["Production: needs approval"] });
    await tickBranch(ctx(db, client));
    expect(db.rows[0]).toMatchObject({ state: "failed", reason: "merge_refused" });
    expect(raw.addComment).toHaveBeenCalledWith(1, expect.stringContaining("Production: needs approval"));
  });

  it("fails at once when commits aren't verified as signed (a person has to fix that)", async () => {
    const db = memoryDb([row(1, { state: "passed", testBranch: "v19-queue/main/pr-1", testSha: sha("c"), testedOnTree: "tree-main", testStartedAt: T0 })]);
    const { client, raw } = fakeClient();
    m.merge.mockResolvedValue({ ok: false, error: "unsigned_commits", reasons: ["1 commit not verified as signed: aaaaaaa (not signed)"] });
    await tickBranch(ctx(db, client));
    expect(db.rows[0]).toMatchObject({ state: "failed", reason: "merge_refused", mergeAttempts: 1 });
    expect(raw.addComment).toHaveBeenCalledWith(1, expect.stringContaining("not verified as signed"));
  });

  it("tries a refused merge again on the next ticks before failing it (the server may still be checking)", async () => {
    const db = memoryDb([row(1, { state: "passed", testBranch: "v19-queue/main/pr-1", testSha: sha("c"), testedOnTree: "tree-main", testStartedAt: T0 })]);
    const { client } = fakeClient();
    m.merge.mockResolvedValue({ ok: false, error: "forgejo_conflict" });
    await tickBranch(ctx(db, client));
    expect(db.rows[0]).toMatchObject({ state: "passed", mergeAttempts: 1, finishedAt: null });
    await tickBranch(ctx(db, client));
    expect(db.rows[0]).toMatchObject({ state: "passed", mergeAttempts: 2 });
    await tickBranch(ctx(db, client));
    expect(db.rows[0]).toMatchObject({ state: "failed", reason: "merge_refused", mergeAttempts: 3 });
  });

  it("decides nothing when the server doesn't answer", async () => {
    const db = memoryDb([row(1, { state: "testing", testBranch: "b", testSha: sha("c"), testStartedAt: T0 })]);
    const { client, raw } = fakeClient({ getPull: vi.fn(async () => { throw new Error("down"); }) });
    expect(await tickBranch(ctx(db, client))).toBe(0);
    expect(db.rows[0].state).toBe("testing");
    expect(raw.createBranch).not.toHaveBeenCalled();
  });

  it("sends a test that was claimed but never set up back to waiting", async () => {
    const db = memoryDb([row(1, { state: "testing", testStartedAt: T0 })]);
    const { client, raw } = fakeClient();
    await tickBranch(ctx(db, client, new Date(T0.getTime() + 6 * 60_000)));
    // Reset, then started again in the same tick.
    expect(raw.createBranch).toHaveBeenCalledWith("v19-queue/main/pr-1", sha("1"));
    expect(db.rows[0].state).toBe("testing");
  });

  it("releases a merge claimed by a run that was cut off, and merges on a later tick", async () => {
    const claimedAt = new Date(T0.getTime() - 6 * 60_000);
    const db = memoryDb([row(1, { state: "passed", testBranch: "v19-queue/main/pr-1", testSha: sha("c"), testedOnTree: "tree-main", testStartedAt: claimedAt, finishedAt: claimedAt })]);
    const { client, refs, trees } = fakeClient();
    m.merge.mockImplementation(async () => { refs.set("main", sha("d")); trees.set(sha("d"), "tree-test"); return { ok: true, mergedSha: sha("d"), environments: [], restacked: [], restackSummary: "", branchDeleted: false }; });
    await tickBranch(ctx(db, client));
    expect(m.merge).toHaveBeenCalledTimes(1);
    expect(db.rows[0]).toMatchObject({ state: "merged", mergedSha: sha("d") });
  });

  it("never releases a merge claimed moments ago (another run may still be merging it)", async () => {
    const claimedAt = new Date(T0.getTime() - 30_000);
    const db = memoryDb([row(1, { state: "passed", testBranch: "v19-queue/main/pr-1", testSha: sha("c"), testedOnTree: "tree-main", testStartedAt: claimedAt, finishedAt: claimedAt })]);
    const { client } = fakeClient();
    await tickBranch(ctx(db, client));
    expect(m.merge).not.toHaveBeenCalled();
    expect(db.rows[0]).toMatchObject({ state: "passed", finishedAt: claimedAt });
  });

  it("a cut-off merge that did go through leaves the queue as merged elsewhere, never merged twice", async () => {
    const claimedAt = new Date(T0.getTime() - 6 * 60_000);
    const db = memoryDb([row(1, { state: "passed", testBranch: "v19-queue/main/pr-1", testSha: sha("c"), testedOnTree: "tree-main", testStartedAt: claimedAt, finishedAt: claimedAt })]);
    const { client, pulls } = fakeClient();
    pulls.set(1, { state: "merged", headSha: sha("1") });
    await tickBranch(ctx(db, client));
    expect(m.merge).not.toHaveBeenCalled();
    expect(db.rows[0].state).toBe("removed");
  });

  it("a failing check takes the entry out and rebuilds the one behind it on the base", async () => {
    const db = memoryDb([
      row(1, { state: "testing", testBranch: "v19-queue/main/pr-1", testSha: sha("c"), testedOnTree: "tree-main", testStartedAt: T0 }),
      row(2, { state: "testing", testBranch: "v19-queue/main/pr-2", testSha: sha("e"), testedOnEntryId: "e1", testedOnTree: "tree-test", testStartedAt: T0 }),
    ]);
    const { client, raw } = fakeClient({ readStatuses: vi.fn(async (s: string) => (s === sha("c") ? [{ context: "ci/test", state: "failure" }] : [])) });
    await tickBranch(ctx(db, client));
    expect(db.rows[0]).toMatchObject({ state: "failed", reason: "checks_failed", reasonContexts: ["ci/test"] });
    // The failed test branch is kept so people can look at what ran; the one behind is rebuilt on main.
    expect(raw.deleteBranch).not.toHaveBeenCalledWith("v19-queue/main/pr-1");
    expect(raw.createPull).toHaveBeenCalledWith(expect.objectContaining({ base: "main", head: "v19-queue/main/pr-2" }));
    expect(db.rows[1]).toMatchObject({ state: "testing", testedOnEntryId: null });
  });
});
