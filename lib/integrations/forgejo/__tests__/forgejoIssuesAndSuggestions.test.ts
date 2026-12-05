import { beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));

const HEAD = "b".repeat(40);
const BLOB = "c".repeat(40);
const m = vi.hoisted(() => ({
  audit: vi.fn(async (): Promise<boolean> => true),
  marks: vi.fn(async (): Promise<unknown[]> => []),
}));
vi.mock("@/lib/db", () => ({ prisma: {
  repository: { findMany: vi.fn(async () => [{ id: "repo1", remoteOwner: "acme", remoteName: "api", remoteUrl: "https://code.example.com/acme/api.git" }]) },
  branchEnvironmentPolicy: { findMany: vi.fn(async () => []) },
  deployApprovalRequest: { findMany: vi.fn(async () => []) },
  environment: { findMany: vi.fn(async () => []) },
  user: { findMany: vi.fn(async () => [{ id: "u1", name: "Sam", email: "sam@acme.test" }]) },
  auditEvent: { findMany: m.marks },
} }));
vi.mock("@/lib/config/env", () => ({ loadAppEnv: () => ({ appUrl: "https://visionxixlabs.com" }) }));
vi.mock("../forgejoConnection", () => ({ loadForgejoCredential: vi.fn(async () => ({ baseUrl: "https://code.example.com", token: "tok" })), recordForgejoCheck: vi.fn() }));
vi.mock("../forgejoMergeApprovals", () => ({ MERGE_APPROVAL_KIND: "merge", mergeApprovalSubject: (o: string, n: string) => `forgejo:${o}/${n}`, v19ApprovedEnvironmentsFor: vi.fn(async () => []) }));
vi.mock("@/lib/releaseops/auditEventResponder", () => ({ appendAuditEvent: m.audit }));

import { applySuggestionFromV19, loadPullReview, setThreadResolvedFromV19 } from "../forgejoCode";
import { commentOnIssueFromV19, loadIssue, openIssueFromV19, setIssueLabelsFromV19 } from "../forgejoIssues";

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const b64 = (text: string) => Buffer.from(text, "utf-8").toString("base64");
const FILE = "export const retries = 3;\nexport const delay = 100;\n";
const SUGGESTION = "**Lee** (via V19):\n\nUse five:\n```suggestion\nexport const retries = 5;\n```";

function server(opts: { pull?: Record<string, unknown>; comment?: Record<string, unknown>; fileStatus?: number; issue?: Record<string, unknown> } = {}) {
  const writes: Array<{ method: string; path: string; body: Record<string, unknown> }> = [];
  const fetchImpl = vi.fn(async (url: URL | string, init?: RequestInit) => {
    const u = new URL(String(url));
    const path = u.pathname;
    if (init?.method && init.method !== "GET") {
      writes.push({ method: init.method, path, body: init.body ? JSON.parse(String(init.body)) : {} });
      if (path.endsWith("/contents/src/retry.ts")) return opts.fileStatus ? new Response(null, { status: opts.fileStatus }) : json({ commit: { sha: "d".repeat(40) } }, 200);
      if (path === "/api/v1/repos/acme/api/issues") return json({ number: 9 }, 201);
      return json({ id: 77 }, 201);
    }
    if (path === "/api/v1/user") return json({ login: "v19-bot" });
    if (path === "/api/v1/repos/acme/api") return json({ name: "api", full_name: "acme/api", html_url: "https://code.example.com/acme/api", default_branch: "main", open_issues_count: 1 });
    if (path === "/api/v1/repos/acme/api/pulls/3") return json({ number: 3, title: "Retry", body: "", state: "open", merged: false, mergeable: true, html_url: "https://code.example.com/acme/api/pulls/3", user: { login: "dana" }, head: { ref: "feature/retry", sha: HEAD, repo: { full_name: "acme/api" } }, base: { ref: "main" }, ...opts.pull });
    if (path === "/api/v1/repos/acme/api/pulls/3/reviews/11/comments") return json([{ id: 21, pull_request_review_id: 11, user: { login: "v19-bot" }, body: SUGGESTION, path: "src/retry.ts", commit_id: HEAD, position: 1, original_position: 0, created_at: "2026-12-03T00:00:00Z", ...opts.comment }]);
    if (path === "/api/v1/repos/acme/api/contents/src/retry.ts") return json({ type: "file", sha: BLOB, size: FILE.length, encoding: "base64", content: b64(FILE) });
    if (path === "/api/v1/repos/acme/api/labels") return json([{ id: 1, name: "bug", color: "e11d48" }, { id: 2, name: "payments", color: "0ea5e9" }]);
    if (path === "/api/v1/repos/acme/api/issues/5") return json({ number: 5, title: "Wrong currency", body: "Seen on EUR.\n\n_Opened in V19 by **Sam**._", state: "open", user: { login: "v19-bot" }, labels: [{ name: "bug", color: "e11d48" }], html_url: "https://code.example.com/acme/api/issues/5", pull_request: null, ...opts.issue });
    if (path === "/api/v1/repos/acme/api/issues/5/timeline") return json([
      { id: 1, type: "label", body: "1", user: { login: "samir" }, label: { name: "bug", color: "e11d48" }, created_at: "2026-12-03T00:00:00Z" },
      { id: 2, type: "comment", body: "Reproduced", user: { login: "samir" }, created_at: "2026-12-03T00:01:00Z" },
      { id: 3, type: "close", user: { login: "samir" }, created_at: "2026-12-03T00:02:00Z" },
      { id: 4, type: "comment_ref", user: { login: "dana" }, ref_issue: { number: 4, title: "Fix currency", state: "open", pull_request: {} }, created_at: "2026-12-03T00:03:00Z" },
      { id: 5, type: "assignees", user: { login: "dana" }, created_at: "2026-12-03T00:04:00Z" },
    ]);
    return new Response(null, { status: 404 });
  });
  return { fetchImpl: fetchImpl as unknown as typeof fetch, writes };
}

const apply = { organizationId: "o", userId: "u1", userName: "Sam", repository: "acme/api", number: 3, headSha: HEAD, reviewId: 11, commentId: 21, rootId: 21 };

beforeEach(() => { vi.clearAllMocks(); m.audit.mockResolvedValue(true); m.marks.mockResolvedValue([]); });

describe("applySuggestionFromV19", () => {
  it("commits exactly the suggested line to the pull request's branch, against the file it read, then resolves the conversation", async () => {
    const s = server();
    const r = await applySuggestionFromV19({ ...apply, fetchImpl: s.fetchImpl });
    expect(r).toEqual({ ok: true, commitSha: "d".repeat(40) });
    const put = s.writes.find((write) => write.method === "PUT");
    expect(put?.path).toBe("/api/v1/repos/acme/api/contents/src/retry.ts");
    expect(put?.body).toMatchObject({ branch: "feature/retry", sha: BLOB });
    expect(Buffer.from(String(put?.body.content), "base64").toString("utf-8")).toBe("export const retries = 5;\nexport const delay = 100;\n");
    expect(String(put?.body.message)).toContain("Apply suggestion from Lee");
    expect(String(put?.body.message)).toContain("Applied in V19 by Sam");
    expect(m.audit.mock.calls.map((call) => (call as unknown[])[1])).toEqual([
      expect.objectContaining({ kind: "forgejo.pull_suggestion_applied" }),
      expect.objectContaining({ kind: "forgejo.pull_thread_resolved", detailJson: { number: 3, rootId: 21 } }),
    ]);
  });

  it("refuses when the branch moved since the page loaded", async () => {
    const s = server({ pull: { head: { ref: "feature/retry", sha: "e".repeat(40) } } });
    expect(await applySuggestionFromV19({ ...apply, fetchImpl: s.fetchImpl })).toEqual({ ok: false, error: "head_changed" });
    expect(s.writes).toEqual([]);
  });

  it("refuses a suggestion written on an earlier commit, a comment without one, and a fork's branch", async () => {
    expect(await applySuggestionFromV19({ ...apply, fetchImpl: server({ comment: { commit_id: "f".repeat(40) } }).fetchImpl })).toEqual({ ok: false, error: "suggestion_outdated" });
    expect(await applySuggestionFromV19({ ...apply, fetchImpl: server({ comment: { body: "Just a note" } }).fetchImpl })).toEqual({ ok: false, error: "no_suggestion" });
    expect(await applySuggestionFromV19({ ...apply, fetchImpl: server({ pull: { head: { ref: "f", sha: HEAD, repo: { full_name: "mallory/api" } } } }).fetchImpl })).toEqual({ ok: false, error: "fork_branch" });
  });

  it("follows the line's text, not the commit: still applies after unrelated pushes, refuses once the line changed", async () => {
    const hunk = (text: string) => `@@ -0,0 +1,2 @@\n+${text}`;
    const older = { commit_id: "f".repeat(40) };
    expect(await applySuggestionFromV19({ ...apply, fetchImpl: server({ comment: { ...older, diff_hunk: hunk("export const retries = 3;") } }).fetchImpl })).toMatchObject({ ok: true });
    expect(await applySuggestionFromV19({ ...apply, fetchImpl: server({ comment: { ...older, diff_hunk: hunk("export const retries = 2;") } }).fetchImpl })).toEqual({ ok: false, error: "suggestion_outdated" });
  });

  it("reports the server refusing because the file changed in between", async () => {
    const s = server({ fileStatus: 409 });
    expect(await applySuggestionFromV19({ ...apply, fetchImpl: s.fetchImpl })).toEqual({ ok: false, error: "forgejo_conflict" });
    expect(m.audit).not.toHaveBeenCalled();
  });
});

describe("conversations", () => {
  it("records resolving in the audit trail, and fails loudly when it can't", async () => {
    const s = server();
    expect(await setThreadResolvedFromV19({ organizationId: "o", userId: "u1", repository: "acme/api", number: 3, reviewId: 11, rootId: 21, resolved: true, fetchImpl: s.fetchImpl })).toEqual({ ok: true });
    expect(m.audit).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ kind: "forgejo.pull_thread_resolved", detailJson: { number: 3, rootId: 21 }, actorUserId: "u1" }));
    m.audit.mockResolvedValueOnce(false);
    expect(await setThreadResolvedFromV19({ organizationId: "o", userId: "u1", repository: "acme/api", number: 3, reviewId: 11, rootId: 21, resolved: false, fetchImpl: s.fetchImpl })).toEqual({ ok: false, error: "audit_unavailable" });
    expect(await setThreadResolvedFromV19({ organizationId: "o", userId: "u1", repository: "acme/api", number: 3, reviewId: 11, rootId: 999, resolved: true, fetchImpl: s.fetchImpl })).toEqual({ ok: false, error: "comment_not_found" });
  });

  it("shows a conversation as resolved by the person who resolved it in V19", async () => {
    m.marks.mockResolvedValue([{ kind: "forgejo.pull_thread_resolved", detailJson: { number: 3, rootId: 21 }, actorUserId: "u1", createdAt: new Date("2026-12-03T01:00:00Z") }]);
    const s = server();
    const fetchImpl = (async (url: URL | string, init?: RequestInit) => {
      const path = new URL(String(url)).pathname;
      if (path === "/api/v1/repos/acme/api/pulls/3/reviews") return json([{ id: 11, user: { login: "v19-bot" }, state: "COMMENT", commit_id: HEAD }]);
      if (path.endsWith("/files") || path.endsWith("/commits") || path.endsWith("/issues/3/comments")) return json([]);
      if (path.endsWith(".diff")) return new Response("", { status: 200 });
      if (path.includes("/status")) return json({ statuses: [] });
      return (s.fetchImpl as unknown as (u: URL | string, i?: RequestInit) => Promise<Response>)(url, init);
    }) as typeof fetch;
    const r = await loadPullReview("o", "u1", "acme", "api", 3, fetchImpl);
    if (!r.ok) throw new Error(r.error);
    expect(r.data.threads).toEqual([expect.objectContaining({ rootId: 21, resolved: true, resolvedBy: "Sam" })]);
  });
});

describe("issues", () => {
  it("opens an issue with the person's name and only labels the repository has", async () => {
    const s = server();
    expect(await openIssueFromV19({ organizationId: "o", userId: "u1", userName: "Sam", repository: "acme/api", title: "Wrong currency", body: "Seen on EUR.", labels: ["Bug", "nope"], fetchImpl: s.fetchImpl })).toEqual({ ok: true, number: 9 });
    expect(s.writes[0]).toEqual({ method: "POST", path: "/api/v1/repos/acme/api/issues", body: { title: "Wrong currency", body: "Seen on EUR.\n\n_Opened in V19 by **Sam**._", labels: [1] } });
    expect(m.audit).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ kind: "forgejo.issue_opened" }));
  });

  it("closes with a comment in one step, signed, and audits both", async () => {
    const s = server();
    expect(await commentOnIssueFromV19({ organizationId: "o", userId: "u1", userName: "Sam", repository: "acme/api", number: 5, body: "Fixed in #4", state: "closed", fetchImpl: s.fetchImpl })).toEqual({ ok: true });
    expect(s.writes).toEqual([
      { method: "POST", path: "/api/v1/repos/acme/api/issues/5/comments", body: { body: "**Sam** (via V19):\n\nFixed in #4" } },
      { method: "PATCH", path: "/api/v1/repos/acme/api/issues/5", body: { state: "closed" } },
    ]);
    expect(m.audit.mock.calls.map((call) => ((call as unknown[])[1] as { kind: string }).kind)).toEqual(["forgejo.issue_commented", "forgejo.issue_closed"]);
  });

  it("replaces labels with exactly the chosen ones", async () => {
    const s = server();
    expect(await setIssueLabelsFromV19({ organizationId: "o", userId: "u1", repository: "acme/api", number: 5, labels: ["payments"], fetchImpl: s.fetchImpl })).toEqual({ ok: true });
    expect(s.writes).toEqual([{ method: "PUT", path: "/api/v1/repos/acme/api/issues/5/labels", body: { labels: [2] } }]);
  });

  it("refuses to treat a pull request as an issue", async () => {
    const s = server({ issue: { pull_request: { merged: false } } });
    expect(await loadIssue("o", "acme", "api", 5, s.fetchImpl)).toEqual({ ok: false, error: "issue_not_found" });
    expect(await commentOnIssueFromV19({ organizationId: "o", userId: "u1", userName: "Sam", repository: "acme/api", number: 5, body: "x", fetchImpl: s.fetchImpl })).toEqual({ ok: false, error: "issue_not_found" });
  });

  it("reads the timeline: comments, labels, closes and linked pull requests, skipping what V19 doesn't show", async () => {
    const r = await loadIssue("o", "acme", "api", 5, server().fetchImpl);
    if (!r.ok) throw new Error(r.error);
    expect(r.data.events.map((event) => event.kind)).toEqual(["labeled", "comment", "closed", "referenced"]);
    expect(r.data.events[3]).toMatchObject({ ref: { number: 4, isPull: true } });
    expect(r.data.labels.map((label) => label.name)).toEqual(["bug", "payments"]);
  });
});
