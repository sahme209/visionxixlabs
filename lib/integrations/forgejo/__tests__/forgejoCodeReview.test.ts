import { beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));

const HEAD = "c".repeat(40);
const C1 = "1".repeat(40);
const C2 = "2".repeat(40);
const m = vi.hoisted(() => ({
  policies: vi.fn(async (): Promise<unknown[]> => [{ branchPattern: "main", requireChangeTicket: true, requireTestsPassing: true, requiredCheckNames: ["ci/build"], requireCodeowners: false, environment: { name: "Production" } }]),
  audit: vi.fn(async () => undefined),
}));
vi.mock("@/lib/db", () => ({ prisma: {
  repository: { findMany: vi.fn(async () => [{ id: "repo1", remoteOwner: "acme", remoteName: "api", remoteUrl: "https://code.example.com/acme/api.git" }]) },
  branchEnvironmentPolicy: { findMany: m.policies },
  deployApprovalRequest: { findMany: vi.fn(async () => []) },
  environment: { findMany: vi.fn(async () => []) },
  user: { findMany: vi.fn(async () => []) },
} }));
vi.mock("@/lib/config/env", () => ({ loadAppEnv: () => ({ appUrl: "https://visionxixlabs.com" }) }));
vi.mock("../forgejoConnection", () => ({ loadForgejoCredential: vi.fn(async () => ({ baseUrl: "https://code.example.com", token: "tok" })), recordForgejoCheck: vi.fn() }));
vi.mock("../forgejoMergeApprovals", () => ({ MERGE_APPROVAL_KIND: "merge", mergeApprovalSubject: (o: string, n: string) => `forgejo:${o}/${n}`, v19ApprovedEnvironmentsFor: vi.fn(async () => []) }));
vi.mock("@/lib/releaseops/auditEventResponder", () => ({ appendAuditEvent: m.audit }));

import { createPullFromV19, lineCommentFromV19, loadCompare } from "../forgejoCode";
import { createForgejoCodeClient } from "../forgejoCodeClient";
import { mergePlanFor } from "../mergeRequirements";
import { rangeMarker } from "../suggestions";

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const credential = { baseUrl: "https://code.example.com", token: "tok" };
const pullJson = (over: Record<string, unknown> = {}) => ({ number: 3, title: "Retry", body: "", state: "open", merged: false, mergeable: true, html_url: "https://code.example.com/acme/api/pulls/3", user: { login: "dana" }, head: { ref: "feature/retry", sha: HEAD }, base: { ref: "main" }, labels: [], ...over });
const commit = (sha: string, message: string) => ({ sha, commit: { message, author: { name: "Dana", date: "2026-12-01T00:00:00Z" } } });
const diffOf = (path: string, line: string) => `diff --git a/${path} b/${path}\nnew file mode 100644\n--- /dev/null\n+++ b/${path}\n@@ -0,0 +1 @@\n+${line}\n`;

function server(routes: Record<string, () => Response>) {
  const writes: Array<{ path: string; body: Record<string, unknown> }> = [];
  const fetchImpl = vi.fn(async (url: URL | string, init?: RequestInit) => {
    const u = new URL(String(url));
    if (init?.method === "POST") {
      writes.push({ path: u.pathname, body: JSON.parse(String(init.body)) });
      const route = routes[`POST ${u.pathname}`];
      return route ? route() : json({ id: 77 }, 201);
    }
    const route = routes[u.pathname];
    return route ? route() : new Response(null, { status: 404 });
  });
  return { fetchImpl: fetchImpl as unknown as typeof fetch, writes };
}

beforeEach(() => { vi.clearAllMocks(); });

describe("line comments on the client", () => {
  it("reads comments from each review with the side and line they were left on", async () => {
    const s = server({
      "/api/v1/repos/acme/api/pulls/3/reviews/5/comments": () => json([
        { id: 10, body: "Jitter?", user: { login: "lee" }, path: "src/retry.ts", position: 6, original_position: 0, commit_id: HEAD, pull_request_review_id: 5, created_at: "2026-12-02T00:00:00Z" },
        { id: 11, body: "Why removed?", user: { login: "lee" }, resolver: { login: "dana" }, path: "src/old.ts", position: 0, original_position: 4, commit_id: HEAD, created_at: "2026-12-02T00:01:00Z" },
        { id: 12, body: "no line", user: { login: "lee" }, path: "src/x.ts", position: 0, original_position: 0 },
        { id: 13, body: "evil", user: { login: "lee" }, path: "../etc/passwd", position: 1 },
      ]),
    });
    const client = createForgejoCodeClient(credential, { owner: "acme", name: "api" }, { fetchImpl: s.fetchImpl });
    const comments = await client.listLineComments(3, [5, -1, 5]);
    expect(comments).toEqual([
      expect.objectContaining({ id: 10, reviewId: 5, side: "new", line: 6, path: "src/retry.ts", resolved: false }),
      expect.objectContaining({ id: 11, reviewId: 5, side: "old", line: 4, resolved: true }),
    ]);
  });

  it("posts a single-comment review on the given commit and side", async () => {
    const s = server({ "POST /api/v1/repos/acme/api/pulls/3/reviews": () => json({ id: 9 }) });
    const client = createForgejoCodeClient(credential, { owner: "acme", name: "api" }, { fetchImpl: s.fetchImpl });
    expect(await client.addLineComment(3, { path: "src/a.ts", side: "old", line: 4, body: "hm", commitId: HEAD })).toEqual({ reviewId: 9 });
    expect(s.writes[0].body).toEqual({ event: "COMMENT", body: "", commit_id: HEAD, comments: [{ path: "src/a.ts", body: "hm", old_position: 4 }] });
    await expect(client.addLineComment(3, { path: "../x", side: "new", line: 1, body: "x", commitId: HEAD })).rejects.toThrow();
    await expect(client.addLineComment(3, { path: "a", side: "new", line: 0, body: "x", commitId: HEAD })).rejects.toThrow();
  });

  it("refuses to open a pull request from a branch into itself", async () => {
    const client = createForgejoCodeClient(credential, { owner: "acme", name: "api" }, { fetchImpl: server({}).fetchImpl });
    await expect(client.createPull({ base: "main", head: "main", title: "x", body: "" })).rejects.toThrow("forgejo_conflict");
  });
});

describe("lineCommentFromV19", () => {
  const input = { organizationId: "o", userId: "u1", userName: "Sam", repository: "acme/api", number: 3, headSha: HEAD, path: "src/retry.ts", side: "new" as const, line: 6, body: "Add jitter" };

  it("comments with the reviewer's name and records it", async () => {
    const s = server({ "/api/v1/repos/acme/api/pulls/3": () => json(pullJson()), "POST /api/v1/repos/acme/api/pulls/3/reviews": () => json({ id: 4 }) });
    expect(await lineCommentFromV19({ ...input, fetchImpl: s.fetchImpl })).toEqual({ ok: true, reviewId: 4 });
    expect(s.writes[0].body).toMatchObject({ commit_id: HEAD, comments: [{ path: "src/retry.ts", new_position: 6, body: "**Sam** (via V19):\n\nAdd jitter" }] });
    expect(m.audit).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ kind: "forgejo.pull_line_commented", actorUserId: "u1" }));
  });

  it("refuses when the pull request moved on, so a comment never lands on the wrong line", async () => {
    const s = server({ "/api/v1/repos/acme/api/pulls/3": () => json(pullJson({ head: { ref: "feature/retry", sha: "d".repeat(40) } })) });
    expect(await lineCommentFromV19({ ...input, fetchImpl: s.fetchImpl })).toEqual({ ok: false, error: "head_changed" });
    expect(s.writes).toEqual([]);
  });

  it("refuses on a closed pull request", async () => {
    const s = server({ "/api/v1/repos/acme/api/pulls/3": () => json(pullJson({ state: "closed" })) });
    expect(await lineCommentFromV19({ ...input, fetchImpl: s.fetchImpl })).toEqual({ ok: false, error: "pull_request_closed" });
  });

  it("comments on a range of lines, marking which lines it covers", async () => {
    const text = Array.from({ length: 8 }, (_, i) => `line ${i + 1}`).join("\n") + "\n";
    const file = () => json({ type: "file", name: "retry.ts", path: "src/retry.ts", sha: "c".repeat(40), size: text.length, encoding: "base64", content: Buffer.from(text).toString("base64") });
    const s = server({ "/api/v1/repos/acme/api/pulls/3": () => json(pullJson()), "/api/v1/repos/acme/api/contents/src/retry.ts": file, "POST /api/v1/repos/acme/api/pulls/3/reviews": () => json({ id: 4 }) });
    expect(await lineCommentFromV19({ ...input, startLine: 4, fetchImpl: s.fetchImpl })).toEqual({ ok: true, reviewId: 4 });
    const body = String((s.writes[0].body.comments as Array<{ body: string }>)[0].body);
    expect(body).toBe(`**Sam** (via V19):\n\n${rangeMarker(4, 6, ["line 4", "line 5", "line 6"])}Add jitter`);
    expect(m.audit).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ detailJson: expect.objectContaining({ startLine: 4, line: 6 }) }));
  });

  it("refuses ranges on the old side, too long or past the file", async () => {
    const text = "a\nb\n";
    const file = () => json({ type: "file", name: "retry.ts", path: "src/retry.ts", sha: "c".repeat(40), size: text.length, encoding: "base64", content: Buffer.from(text).toString("base64") });
    for (const over of [{ side: "old" as const, startLine: 2 }, { startLine: 0 }, { line: 200, startLine: 50 }, { startLine: 3 }]) {
      const s = server({ "/api/v1/repos/acme/api/pulls/3": () => json(pullJson()), "/api/v1/repos/acme/api/contents/src/retry.ts": file });
      expect(await lineCommentFromV19({ ...input, ...over, fetchImpl: s.fetchImpl })).toEqual({ ok: false, error: "range_invalid" });
      expect(s.writes).toEqual([]);
    }
  });
});

const compareRoutes = (extra: Record<string, () => Response> = {}) => ({
  "/api/v1/repos/acme/api": () => json({ name: "api", full_name: "acme/api", html_url: "https://code.example.com/acme/api", default_branch: "main" }),
  "/api/v1/repos/acme/api/branches": () => json([
    { name: "main", protected: true, commit: { id: C1, message: "init", timestamp: "2026-11-01T00:00:00Z" } },
    { name: "old", commit: { id: C1, timestamp: "2026-11-02T00:00:00Z" } },
    { name: "feature/retry", commit: { id: C2, timestamp: "2026-12-02T00:00:00Z" } },
  ]),
  "/api/v1/repos/acme/api/pulls": () => json([]),
  "/api/v1/repos/acme/api/compare/main...feature/retry": () => json({ total_commits: 2, commits: [commit(C2, "Add key"), commit(C1, "Add retry")] }),
  [`/api/v1/repos/acme/api/git/commits/${C1}.diff`]: () => new Response(diffOf("src/billing/retry.ts", "export const retry = 1;")),
  [`/api/v1/repos/acme/api/git/commits/${C2}.diff`]: () => new Response(diffOf("src/config.ts", 'const key = "AKIAABCDEFGHIJKLMNOP";')),
  ...extra,
});

describe("loadCompare", () => {
  it("defaults to the default branch and the newest other branch, with risk across every commit", async () => {
    const s = server(compareRoutes());
    const r = await loadCompare("o", "acme", "api", "", "", s.fetchImpl);
    if (!r.ok) throw new Error(r.error);
    expect(r.data).toMatchObject({ base: "main", head: "feature/retry", existingPull: null, compare: { totalCommits: 2 } });
    expect(r.data.compare?.commits.map((c) => c.title)).toEqual(["Add retry", "Add key"]);
    expect(r.data.files.map((file) => file.path)).toEqual(["src/billing/retry.ts", "src/config.ts"]);
    expect(r.data.risk.level).toBe("critical");
    expect(r.data.plan).toEqual({ environments: ["Production"], review: true, approvals: 1, commitMessage: null, authorDomains: [], deployFirst: [], fileRules: null, secrets: false, dependencies: false, codeOwners: false, conversations: false, upToDate: false, titleRules: [], branchPatterns: [], trial: [], changeTicket: true, tests: true, checkNames: ["ci/build"] });
  });

  it("points at an already open pull request for the same branches", async () => {
    const s = server(compareRoutes({ "/api/v1/repos/acme/api/pulls": () => json([pullJson({ number: 8 })]) }));
    const r = await loadCompare("o", "acme", "api", "main", "feature/retry", s.fetchImpl);
    expect(r.ok && r.data.existingPull?.number).toBe(8);
  });
});

describe("createPullFromV19", () => {
  const input = { organizationId: "o", userId: "u1", userName: "Sam", repository: "acme/api", base: "main", head: "feature/retry", title: "Retry charges CHG12345", body: "Why" };

  it("opens it with the author's name in the description and records it", async () => {
    const s = server(compareRoutes({ "POST /api/v1/repos/acme/api/pulls": () => json({ number: 12, html_url: "https://code.example.com/acme/api/pulls/12" }, 201) }));
    expect(await createPullFromV19({ ...input, fetchImpl: s.fetchImpl })).toEqual({ ok: true, number: 12 });
    expect(s.writes[0].body).toEqual({ base: "main", head: "feature/retry", title: "Retry charges CHG12345", body: "Why\n\n_Opened in V19 by **Sam**._" });
    expect(m.audit).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ kind: "forgejo.pull_opened" }));
  });

  it("refuses a duplicate or an empty branch", async () => {
    const dup = server(compareRoutes({ "/api/v1/repos/acme/api/pulls": () => json([pullJson({ number: 8 })]) }));
    expect(await createPullFromV19({ ...input, fetchImpl: dup.fetchImpl })).toEqual({ ok: false, error: "already_open", number: 8 });
    const empty = server(compareRoutes({ "/api/v1/repos/acme/api/compare/main...feature/retry": () => json({ total_commits: 0, commits: [] }) }));
    expect(await createPullFromV19({ ...input, fetchImpl: empty.fetchImpl })).toEqual({ ok: false, error: "nothing_to_compare" });
    expect(dup.writes).toEqual([]);
    expect(empty.writes).toEqual([]);
  });
});

describe("mergePlanFor", () => {
  it("is empty for a branch no rule covers", () => {
    expect(mergePlanFor([{ branchPattern: "main", environmentName: "Prod", requireChangeTicket: true, requireTestsPassing: false, requiredCheckNames: [] }], "develop")).toEqual({ environments: [], review: false, approvals: 1, commitMessage: null, authorDomains: [], deployFirst: [], fileRules: null, secrets: false, dependencies: false, codeOwners: false, conversations: false, upToDate: false, titleRules: [], branchPatterns: [], trial: [], changeTicket: false, tests: false, checkNames: [] });
  });
});
