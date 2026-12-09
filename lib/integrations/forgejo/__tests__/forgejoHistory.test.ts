import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));

const m = vi.hoisted(() => ({ audit: vi.fn(async (): Promise<boolean> => true) }));
vi.mock("@/lib/db", () => ({ prisma: {
  repository: { findMany: vi.fn(async () => [{ id: "repo1", remoteOwner: "acme", remoteName: "api", remoteUrl: "https://code.example.com/acme/api.git" }]) },
} }));
vi.mock("../forgejoConnection", () => ({ loadForgejoCredential: vi.fn(async () => ({ baseUrl: "https://code.example.com", token: "tok" })) }));
vi.mock("@/lib/releaseops/auditEventResponder", () => ({ appendAuditEvent: m.audit }));

import { branchDeleteBlock, dayHeading, groupByDay, rollupState, sortBranches, type BranchRow } from "../history";
import { createForgejoCodeClient } from "../forgejoCodeClient";
import { deleteBranchFromV19, loadBranches, loadCommitHistory, loadCommitView, restoreBranchFromV19 } from "../forgejoHistory";
import { codeBranchesPath, codeCommitPath, codeCommitsPath, codeReleasesPath } from "../codePaths";

const A = "a".repeat(40);
const B = "b".repeat(40);
const credential = { baseUrl: "https://code.example.com", token: "tok" };
const json = (body: unknown, status = 200, headers: Record<string, string> = {}) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });
const status = (state: string) => ({ context: "ci", state, description: "", targetUrl: null });

function server(routes: Record<string, (u: URL) => Response>) {
  const calls: Array<{ method: string; path: string; search: string; body: unknown }> = [];
  const fetchImpl = vi.fn(async (url: URL | string, init?: RequestInit) => {
    const u = new URL(String(url));
    const method = init?.method ?? "GET";
    calls.push({ method, path: u.pathname, search: u.search, body: init?.body ? JSON.parse(String(init.body)) : undefined });
    const route = routes[`${method} ${u.pathname}`] ?? routes[u.pathname];
    return route ? route(u) : new Response(null, { status: 404 });
  });
  return { fetchImpl: fetchImpl as unknown as typeof fetch, calls };
}

const repo = { name: "api", full_name: "acme/api", html_url: "https://code.example.com/acme/api", default_branch: "main" };
const branch = (name: string, sha: string, over: Record<string, unknown> = {}) => ({ name, protected: false, commit: { id: sha, message: `tip of ${name}`, timestamp: "2026-12-04T10:00:00Z" }, ...over });
const pull = (number: number, head: string) => ({ number, title: `PR ${number}`, state: "open", html_url: `https://code.example.com/acme/api/pulls/${number}`, user: { login: "lee" }, head: { ref: head, sha: A, repo: { full_name: "acme/api" } }, base: { ref: "main" }, labels: [] });

describe("history helpers", () => {
  it("rolls checks up: failure, then running, then success", () => {
    expect(rollupState([])).toBe("none");
    expect(rollupState([status("success"), status("error")])).toBe("failure");
    expect(rollupState([status("success"), status("pending")])).toBe("pending");
    expect(rollupState([status("success"), status("skipped")])).toBe("success");
    expect(rollupState([status("weird")])).toBe("pending");
  });

  it("groups by UTC day keeping order, undated last", () => {
    const groups = groupByDay([{ d: "2026-12-05T10:00:00Z" }, { d: "2026-12-05T01:00:00Z" }, { d: "2026-12-04T23:00:00Z" }, { d: null }], (row) => row.d);
    expect(groups.map((group) => [group.day, group.items.length])).toEqual([["2026-12-05", 2], ["2026-12-04", 1], [null, 1]]);
    expect(dayHeading("2026-12-04")).toBe("Dec 4, 2026");
    expect(dayHeading(null)).toBe("Undated");
  });

  it("orders branches default first, then newest, and says why one can't be deleted", () => {
    const row = (name: string, updatedAt: string | null, over: Partial<BranchRow> = {}): BranchRow => ({ name, protected: false, sha: A, message: "", updatedAt, isDefault: false, ahead: null, behind: null, pull: null, ...over });
    expect(sortBranches([row("old", "2026-01-01T00:00:00Z"), row("none", null), row("main", "2025-01-01T00:00:00Z", { isDefault: true }), row("new", "2026-12-01T00:00:00Z")]).map((r) => r.name)).toEqual(["main", "new", "old", "none"]);
    expect(branchDeleteBlock({ isDefault: true, protected: false, pull: null })).toBe("default_branch");
    expect(branchDeleteBlock({ isDefault: false, protected: true, pull: null })).toBe("branch_protected");
    expect(branchDeleteBlock({ isDefault: false, protected: false, pull: { number: 2, title: "x", state: "open" } })).toBe("branch_has_open_pull");
    expect(branchDeleteBlock({ isDefault: false, protected: false, pull: null })).toBeNull();
  });

  it("builds history URLs", () => {
    expect(codeCommitsPath("acme", "api", "main", "src/a.ts", 2)).toBe("/control/code/acme/api/commits?ref=main&path=src%2Fa.ts&page=2");
    expect(codeCommitPath("acme", "api", A)).toBe(`/control/code/acme/api/commit/${A}`);
    expect(codeBranchesPath("acme", "api")).toBe("/control/code/acme/api/branches");
    expect(codeReleasesPath("acme", "api", "tags")).toBe("/control/code/acme/api/releases?tab=tags");
  });
});

describe("history client methods", () => {
  it("reads a commit with stats, files and its signature check", async () => {
    const s = server({ [`/api/v1/repos/acme/api/git/commits/${A}`]: () => json({ sha: A, commit: { message: "Fix\n\nBody", author: { name: "Lee", date: "2026-12-04T00:00:00Z" }, committer: { name: "Bot", date: "2026-12-04T01:00:00Z" }, verification: { verified: true, reason: "", signer: { name: "Lee" } } }, author: { login: "lee" }, parents: [{ sha: B }], stats: { additions: 3, deletions: 1 }, files: [{ filename: "a.ts", status: "modified" }] }) });
    const client = createForgejoCodeClient(credential, { owner: "acme", name: "api" }, { fetchImpl: s.fetchImpl });
    expect(await client.getCommit(A)).toMatchObject({ title: "Fix", message: "Fix\n\nBody", committerName: "Bot", verified: { ok: true, signer: "Lee" }, additions: 3, deletions: 1, parents: [B], files: [{ path: "a.ts", status: "modified" }] });
    expect(await client.getCommit("nope")).toBeNull();
    expect(await client.getCommit(B)).toBeNull();
  });

  it("counts commits from the server's total header, ahead/behind with not=", async () => {
    const s = server({ "/api/v1/repos/acme/api/commits": (u) => json([], 200, { "x-total-count": u.searchParams.get("not") ? "2" : "40" }) });
    const client = createForgejoCodeClient(credential, { owner: "acme", name: "api" }, { fetchImpl: s.fetchImpl });
    expect(await client.countCommits("main")).toBe(40);
    expect(await client.countCommits("feature", "main")).toBe(2);
    expect(s.calls[1].search).toContain("not=main");
    expect(s.calls[1].search).toContain("limit=1");
    expect(await client.countCommits("bad..ref")).toBeNull();
  });

  it("lists tags and releases, dropping download links to other servers", async () => {
    const s = server({
      "/api/v1/repos/acme/api/tags": () => json([{ name: "v1", commit: { sha: A }, zipball_url: "https://code.example.com/acme/api/archive/v1.zip", tarball_url: "https://evil.example.com/x.tar.gz" }]),
      "/api/v1/repos/acme/api/releases": () => json([{ id: 9, tag_name: "v1", name: "", body: "notes", prerelease: true, published_at: "2026-12-04T00:00:00Z", author: { login: "lee" }, assets: [{ id: 1, name: "app.zip", size: 10, download_count: 3, browser_download_url: "https://code.example.com/attachments/1" }, { id: 2, name: "x", browser_download_url: "https://evil.example.com/2" }] }]),
    });
    const client = createForgejoCodeClient(credential, { owner: "acme", name: "api" }, { fetchImpl: s.fetchImpl });
    expect(await client.listTags()).toEqual([{ name: "v1", sha: A, message: "", zipUrl: "https://code.example.com/acme/api/archive/v1.zip", tarUrl: null }]);
    const [release] = await client.listReleases();
    expect(release).toMatchObject({ id: 9, tag: "v1", name: "v1", prerelease: true, draft: false, author: "lee" });
    expect(release.assets.map((asset) => asset.url)).toEqual(["https://code.example.com/attachments/1", null]);
    expect(s.calls[1].search).not.toContain("draft");
  });

  it("finds the pull request a commit came from, and deletes and creates branches", async () => {
    const s = server({ [`/api/v1/repos/acme/api/commits/${A}/pull`]: () => json({ number: 7, title: "Add x", html_url: "https://code.example.com/acme/api/pulls/7" }), "DELETE /api/v1/repos/acme/api/branches/feature/x": () => new Response(null, { status: 204 }), "POST /api/v1/repos/acme/api/branches": () => json({ name: "feature/x" }, 201) });
    const client = createForgejoCodeClient(credential, { owner: "acme", name: "api" }, { fetchImpl: s.fetchImpl });
    expect(await client.pullForCommit(A)).toEqual({ number: 7, title: "Add x" });
    expect(await client.pullForCommit(B)).toBeNull();
    await client.deleteBranch("feature/x");
    await client.createBranch("feature/x", A);
    expect(s.calls.filter((c) => c.method !== "GET").map((c) => [c.method, c.path, c.body])).toEqual([["DELETE", "/api/v1/repos/acme/api/branches/feature/x", undefined], ["POST", "/api/v1/repos/acme/api/branches", { new_branch_name: "feature/x", old_ref_name: A }]]);
  });
});

describe("history loaders", () => {
  const routes = {
    "/api/v1/repos/acme/api": () => json(repo),
    "/api/v1/repos/acme/api/branches": () => json([branch("main", A, { protected: true }), branch("feature", B), branch("old", B, { commit: { id: B, message: "x", timestamp: "2026-11-01T00:00:00Z" } })]),
    "/api/v1/repos/acme/api/pulls": () => json([pull(5, "feature")]),
    "/api/v1/repos/acme/api/commits": (u: URL) => u.searchParams.get("limit") === "1" ? json([], 200, { "x-total-count": u.searchParams.get("not") === "main" ? "3" : u.searchParams.get("not") ? "1" : "12" }) : json([{ sha: A, commit: { message: "One", author: { name: "Lee", date: "2026-12-04T00:00:00Z" } } }, { sha: B, commit: { message: "Two", author: { name: "Kim", date: "2026-12-03T00:00:00Z" } } }]),
    [`/api/v1/repos/acme/api/commits/${A}/status`]: () => json({ statuses: [{ context: "ci", status: "failure" }] }),
    [`/api/v1/repos/acme/api/commits/${B}/status`]: () => json({ statuses: [] }),
  };

  it("loads a page of commits with each commit's checks and the total", async () => {
    const s = server(routes);
    vi.stubGlobal("fetch", s.fetchImpl);
    const loaded = await loadCommitHistory("org", "acme", "api", { ref: "main" });
    vi.unstubAllGlobals();
    expect(loaded).toMatchObject({ ok: true, data: { ref: "main", total: 12, hasMore: false, checks: { [A]: "failure", [B]: "none" } } });
  });

  it("marks each commit's signature, and still lists commits without badges when the server can't check signatures", async () => {
    const signedRow = { sha: A, commit: { message: "One", author: { name: "Lee", date: "2026-12-04T00:00:00Z" }, committer: { email: "other@example.test" }, verification: { verified: true, reason: "lee / 4C26D004EE7C2182", signer: { name: "lee", email: "lee@example.test", username: "lee" } } } };
    const signed = server({ ...routes, "/api/v1/repos/acme/api/commits": (u: URL) => u.searchParams.get("limit") === "1" ? json([], 200, { "x-total-count": "1" }) : json([signedRow]) });
    vi.stubGlobal("fetch", signed.fetchImpl);
    const loaded = await loadCommitHistory("org", "acme", "api", { ref: "main" });
    vi.unstubAllGlobals();
    if (!loaded.ok) throw new Error(loaded.error);
    expect(loaded.data.signaturesRead).toBe(true);
    // The server has no signing key (404), so a key that isn't the committer's is someone else's.
    expect(loaded.data.commits[0]!.verified).toMatchObject({ ok: true, serverKey: false, committerEmail: "other@example.test" });

    const failing = server({ ...routes, "/api/v1/repos/acme/api/commits": (u: URL) => u.searchParams.get("verification") === "true" && u.searchParams.get("limit") !== "1" ? new Response("boom", { status: 500 }) : routes["/api/v1/repos/acme/api/commits"](u) });
    vi.stubGlobal("fetch", failing.fetchImpl);
    const fallback = await loadCommitHistory("org", "acme", "api", { ref: "main" });
    vi.unstubAllGlobals();
    if (!fallback.ok) throw new Error(fallback.error);
    expect(fallback.data.signaturesRead).toBe(false);
    expect(fallback.data.commits.map((c) => [c.sha, c.verified])).toEqual([[A, undefined], [B, undefined]]);
  });

  it("loads branches with ahead/behind and their open pull request", async () => {
    const s = server(routes);
    vi.stubGlobal("fetch", s.fetchImpl);
    const loaded = await loadBranches("org", "acme", "api");
    vi.unstubAllGlobals();
    if (!loaded.ok) throw new Error(loaded.error);
    expect(loaded.data.branches.map((row) => [row.name, row.isDefault, row.ahead, row.behind, row.pull?.number ?? null])).toEqual([["main", true, null, null, null], ["feature", false, 3, 1, 5], ["old", false, 3, 1, null]]);
  });

  it("refuses a commit that isn't in the repository", async () => {
    const s = server(routes);
    vi.stubGlobal("fetch", s.fetchImpl);
    expect(await loadCommitView("org", "acme", "api", "f".repeat(40))).toEqual({ ok: false, error: "forgejo_not_found" });
    expect(await loadCommitView("org", "acme", "web", A)).toEqual({ ok: false, error: "repository_not_registered" });
    vi.unstubAllGlobals();
  });
});

describe("deleteBranchFromV19 / restoreBranchFromV19", () => {
  const base = { organizationId: "org", userId: "u1", repository: "acme/api" };
  const routes = {
    "/api/v1/repos/acme/api": () => json(repo),
    "/api/v1/repos/acme/api/branches": () => json([branch("main", A, { protected: true }), branch("feature", B), branch("old", B), branch("locked", B, { protected: true })]),
    "/api/v1/repos/acme/api/pulls": () => json([pull(5, "feature")]),
    "DELETE /api/v1/repos/acme/api/branches/old": () => new Response(null, { status: 204 }),
    [`/api/v1/repos/acme/api/git/commits/${B}`]: () => json({ sha: B, commit: { message: "x" } }),
    "POST /api/v1/repos/acme/api/branches": () => json({ name: "gone" }, 201),
  };

  it("refuses the default branch, protected branches, branches with open pull requests and moved branches", async () => {
    const { fetchImpl, calls } = server(routes);
    expect(await deleteBranchFromV19({ ...base, branch: "main", sha: A, fetchImpl })).toEqual({ ok: false, error: "default_branch" });
    expect(await deleteBranchFromV19({ ...base, branch: "locked", sha: B, fetchImpl })).toEqual({ ok: false, error: "branch_protected" });
    expect(await deleteBranchFromV19({ ...base, branch: "feature", sha: B, fetchImpl })).toEqual({ ok: false, error: "branch_has_open_pull" });
    expect(await deleteBranchFromV19({ ...base, branch: "old", sha: A, fetchImpl })).toEqual({ ok: false, error: "head_changed" });
    expect(await deleteBranchFromV19({ ...base, branch: "nope", sha: A, fetchImpl })).toEqual({ ok: false, error: "branch_not_found" });
    expect(calls.some((c) => c.method === "DELETE")).toBe(false);
  });

  it("deletes the exact commit, audits it with the commit, and restores it", async () => {
    m.audit.mockClear();
    const { fetchImpl, calls } = server(routes);
    expect(await deleteBranchFromV19({ ...base, branch: "old", sha: B, fetchImpl })).toEqual({ ok: true });
    expect(calls.find((c) => c.method === "DELETE")?.path).toBe("/api/v1/repos/acme/api/branches/old");
    expect(m.audit).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ kind: "forgejo.branch_deleted", subjectId: "repo1", actorUserId: "u1", detailJson: { branch: "old", sha: B } }));
    expect(await restoreBranchFromV19({ ...base, branch: "gone", sha: B, fetchImpl })).toEqual({ ok: true });
    expect(calls.find((c) => c.method === "POST")?.body).toEqual({ new_branch_name: "gone", old_ref_name: B });
    expect(m.audit).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({ kind: "forgejo.branch_restored", detailJson: { branch: "gone", sha: B } }));
    expect(await restoreBranchFromV19({ ...base, branch: "old", sha: B, fetchImpl })).toEqual({ ok: false, error: "branch_exists" });
    expect(await restoreBranchFromV19({ ...base, branch: "gone", sha: A, fetchImpl })).toEqual({ ok: false, error: "branch_not_found" });
  });
});
