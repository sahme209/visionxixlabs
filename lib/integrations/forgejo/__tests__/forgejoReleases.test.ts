import { beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));

const m = vi.hoisted(() => ({ audit: vi.fn(async (): Promise<boolean> => true), envTags: [] as string[], policiesFail: false }));
vi.mock("@/lib/db", () => ({ prisma: {
  repository: { findMany: vi.fn(async () => [{ id: "repo1", remoteOwner: "acme", remoteName: "api", remoteUrl: "https://code.example.com/acme/api.git" }]) },
  branchEnvironmentPolicy: { findMany: vi.fn(async () => {
    if (m.policiesFail) throw new Error("db down");
    return [{ repositoryId: "repo1", environment: { tags: m.envTags } }];
  }) },
} }));
vi.mock("../forgejoConnection", () => ({ loadForgejoCredential: vi.fn(async () => ({ baseUrl: "https://code.example.com", token: "tok" })) }));
vi.mock("@/lib/releaseops/auditEventResponder", () => ({ appendAuditEvent: m.audit }));

import { changeReleaseFromV19, createBranchFromV19, createReleaseFromV19, createTagFromV19, draftReleaseNotes, loadActivity } from "../forgejoReleases";

const A = "a".repeat(40);
const B = "b".repeat(40);
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const R = "/api/v1/repos/acme/api";

function server(routes: Record<string, (u: URL, body: unknown) => Response>) {
  const calls: Array<{ method: string; path: string; search: string; body: unknown }> = [];
  const fetchImpl = vi.fn(async (url: URL | string, init?: RequestInit) => {
    const u = new URL(String(url));
    const method = init?.method ?? "GET";
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({ method, path: u.pathname, search: u.search, body });
    const route = routes[`${method} ${u.pathname}`] ?? (method === "GET" ? routes[u.pathname] : undefined);
    return route ? route(u, body) : new Response(null, { status: 404 });
  });
  return { fetchImpl: fetchImpl as unknown as typeof fetch, calls };
}

const repo = { name: "api", full_name: "acme/api", html_url: "https://code.example.com/acme/api", default_branch: "main" };
const tag = (name: string, sha: string) => ({ name, commit: { sha } });
const release = (id: number, tagName: string, over: Record<string, unknown> = {}) => ({ id, tag_name: tagName, name: tagName, draft: false, prerelease: false, published_at: "2026-11-20T00:00:00Z", ...over });
const commitRow = (sha: string, date: string, login: string | null, additions = 1) => ({ sha, commit: { message: "Change\n", author: { name: login ?? "Ana", date }, committer: { name: "x", date } }, author: login ? { login } : null, parents: [], stats: { additions, deletions: 0, total: additions } });
const base = { organizationId: "org1", userId: "u1", repository: "acme/api" };
beforeEach(() => { m.audit.mockClear(); m.envTags = []; m.policiesFail = false; });

describe("loadActivity", () => {
  it("reads commit pages with stats and reports whether it read everything", async () => {
    const s = server({ [R]: () => json(repo), [`${R}/commits`]: (u) => json(u.searchParams.get("page") === "1" ? [commitRow(A, "2026-12-04T00:00:00Z", "lee", 5), commitRow(B, "2026-12-03T00:00:00Z", null, 2)] : []) });
    const { loadForgejoCredential } = await import("../forgejoConnection");
    expect(loadForgejoCredential).toBeDefined();
    const result = await (async () => {
      const original = globalThis.fetch;
      globalThis.fetch = s.fetchImpl;
      try { return await loadActivity("org1", "acme", "api", new Date("2026-12-05T00:00:00Z")); } finally { globalThis.fetch = original; }
    })();
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data.complete).toBe(true);
    expect(result.data.activity.commitsRead).toBe(2);
    expect(result.data.activity.contributors.map((row) => [row.name, row.additions])).toEqual([["lee", 5], ["Ana", 2]]);
    const pages = s.calls.filter((call) => call.path === `${R}/commits`);
    expect(pages).toHaveLength(8);
    expect(pages[0].search).toContain("stat=true");
  });
});

describe("draftReleaseNotes", () => {
  it("uses the latest full release, its commit time and merged pulls", async () => {
    const s = server({
      [`${R}/releases`]: () => json([release(9, "v1.2.0-rc.1", { prerelease: true }), release(8, "v1.1.0")]),
      [`${R}/tags`]: () => json([tag("v1.2.0-rc.1", B), tag("v1.1.0", A)]),
      [`${R}/git/commits/${A}`]: () => json({ sha: A, commit: { message: "x", author: { name: "a", date: "2026-11-10T00:00:00Z" }, committer: { name: "a", date: "2026-11-10T00:00:00Z" } }, parents: [] }),
      [`${R}/pulls`]: (u) => json(u.searchParams.get("page") === "1" ? [
        { number: 7, title: "Speed up", state: "closed", merged: true, merged_at: "2026-11-15T00:00:00Z", html_url: "https://code.example.com/acme/api/pulls/7", user: { login: "ana" }, head: { ref: "f", sha: A }, base: { ref: "main" } },
        { number: 2, title: "Old", state: "closed", merged: true, merged_at: "2026-11-01T00:00:00Z", html_url: "https://code.example.com/acme/api/pulls/2", user: { login: "lee" }, head: { ref: "g", sha: A }, base: { ref: "main" } },
      ] : []),
      [`${R}/compare/v1.1.0...main`]: () => json({ commits: [] }),
    });
    const result = await draftReleaseNotes({ ...base, tag: "v1.2.0", target: "main", fetchImpl: s.fetchImpl });
    expect(result).toMatchObject({ ok: true, previousTag: "v1.1.0" });
    if (!result.ok) return;
    expect(result.notes).toContain("- Speed up by @ana in #7");
    expect(result.notes).not.toContain("#2");
    expect(result.notes).toContain("@ana made their first contribution in #7");
    expect(result.notes).toContain("[v1.1.0...v1.2.0](/control/code/acme/api/compare?base=v1.1.0&head=v1.2.0)");
    const pre = await draftReleaseNotes({ ...base, tag: "v1.2.0-rc.2", target: "main", prerelease: true, fetchImpl: s.fetchImpl });
    expect(pre).toMatchObject({ ok: true, previousTag: "v1.2.0-rc.1" });
  });
  it("refuses an empty tag", async () => {
    expect(await draftReleaseNotes({ ...base, tag: " ", target: "main", fetchImpl: server({}).fetchImpl })).toEqual({ ok: false, error: "invalid_ref" });
  });
});

describe("creating branches and tags", () => {
  it("creates a branch from a tag at its commit and audits it", async () => {
    const s = server({ [`${R}/branches`]: () => json([{ name: "main", commit: { id: A } }]), [`${R}/commits`]: () => json([commitRow(B, "2026-12-01T00:00:00Z", "lee")]), [`POST ${R}/branches`]: () => json({ name: "release/1.1" }, 201) });
    expect(await createBranchFromV19({ ...base, branch: "release/1.1", from: "v1.1.0", fetchImpl: s.fetchImpl })).toEqual({ ok: true, sha: B });
    expect(s.calls.find((call) => call.method === "POST")?.body).toEqual({ new_branch_name: "release/1.1", old_ref_name: B });
    expect(m.audit).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ kind: "forgejo.branch_created", subjectId: "repo1", actorUserId: "u1", detailJson: { branch: "release/1.1", from: "v1.1.0", sha: B } }));
  });
  it("refuses bad names, existing branches and unknown refs without writing", async () => {
    const s = server({ [`${R}/branches`]: () => json([{ name: "main", commit: { id: A } }]), [`${R}/commits`]: () => json([]) });
    expect(await createBranchFromV19({ ...base, branch: "bad name", from: "main", fetchImpl: s.fetchImpl })).toEqual({ ok: false, error: "invalid_name" });
    expect(await createBranchFromV19({ ...base, branch: "main", from: A, fetchImpl: s.fetchImpl })).toEqual({ ok: false, error: "branch_exists" });
    expect(await createBranchFromV19({ ...base, branch: "x", from: "nope", fetchImpl: s.fetchImpl })).toEqual({ ok: false, error: "ref_not_found" });
    expect(s.calls.some((call) => call.method === "POST")).toBe(false);
    expect(m.audit).not.toHaveBeenCalled();
  });
  it("creates an annotated tag and refuses a duplicate", async () => {
    const s = server({ [`${R}/tags`]: () => json([tag("v1.0.0", A)]), [`POST ${R}/tags`]: () => json(tag("v1.1.0", B), 201) });
    expect(await createTagFromV19({ ...base, tag: "v1.1.0", target: B, message: " Notes ", fetchImpl: s.fetchImpl })).toEqual({ ok: true, sha: B });
    expect(s.calls.find((call) => call.method === "POST")?.body).toEqual({ tag_name: "v1.1.0", target: B, message: "Notes" });
    expect(m.audit).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ kind: "forgejo.tag_created", detailJson: expect.objectContaining({ annotated: true }) }));
    expect(await createTagFromV19({ ...base, tag: "v1.0.0", target: B, message: "", fetchImpl: s.fetchImpl })).toEqual({ ok: false, error: "tag_exists" });
    expect(await createTagFromV19({ ...base, tag: "v1..0", target: B, message: "", fetchImpl: s.fetchImpl })).toEqual({ ok: false, error: "invalid_name" });
  });
});

describe("releases", () => {
  it("cuts a new tag at the resolved commit, or uses an existing tag as it is", async () => {
    const s = server({
      [`${R}/tags`]: () => json([tag("v1.0.0", A)]),
      [`${R}/releases`]: () => json([release(1, "v0.9.0")]),
      [`${R}/commits`]: () => json([commitRow(B, "2026-12-01T00:00:00Z", "lee")]),
      [`POST ${R}/releases`]: (_u, body) => json(release(5, (body as { tag_name: string }).tag_name), 201),
    });
    expect(await createReleaseFromV19({ ...base, tag: "v1.1.0", target: "main", name: " ", body: "notes", draft: true, prerelease: false, fetchImpl: s.fetchImpl })).toEqual({ ok: true, id: 5 });
    expect(s.calls.filter((call) => call.method === "POST")[0].body).toMatchObject({ tag_name: "v1.1.0", target_commitish: B, name: "v1.1.0", draft: true });
    expect(m.audit).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ kind: "forgejo.release_created", summary: expect.stringContaining("Drafted release v1.1.0"), detailJson: expect.objectContaining({ sha: B, newTag: true }) }));
    expect(await createReleaseFromV19({ ...base, tag: "v1.0.0", target: "main", name: "One", body: "", draft: false, prerelease: false, fetchImpl: s.fetchImpl })).toEqual({ ok: true, id: 5 });
    expect(s.calls.filter((call) => call.method === "POST")[1].body).toMatchObject({ tag_name: "v1.0.0", target_commitish: "main" });
    expect(m.audit).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({ detailJson: expect.objectContaining({ sha: A, newTag: false }) }));
  });
  it("refuses a tag that already has a release, or a target that doesn't exist", async () => {
    const s = server({ [`${R}/tags`]: () => json([]), [`${R}/releases`]: () => json([release(1, "v1.0.0")]), [`${R}/commits`]: () => json([]) });
    expect(await createReleaseFromV19({ ...base, tag: "v1.0.0", target: "main", name: "", body: "", draft: false, prerelease: false, fetchImpl: s.fetchImpl })).toEqual({ ok: false, error: "release_exists" });
    expect(await createReleaseFromV19({ ...base, tag: "v2.0.0", target: "gone", name: "", body: "", draft: false, prerelease: false, fetchImpl: s.fetchImpl })).toEqual({ ok: false, error: "ref_not_found" });
    expect(s.calls.some((call) => call.method === "POST")).toBe(false);
  });
  it("publishes a draft and deletes a release, keeping the tag", async () => {
    const s = server({ [`${R}/releases/5`]: () => json(release(5, "v1.1.0", { draft: true })), [`PATCH ${R}/releases/5`]: () => json(release(5, "v1.1.0")), [`DELETE ${R}/releases/5`]: () => new Response(null, { status: 204 }) });
    expect(await changeReleaseFromV19({ ...base, id: 5, action: "publish", fetchImpl: s.fetchImpl })).toEqual({ ok: true });
    expect(s.calls.find((call) => call.method === "PATCH")?.body).toEqual({ draft: false });
    expect(await changeReleaseFromV19({ ...base, id: 5, action: "delete", fetchImpl: s.fetchImpl })).toEqual({ ok: true });
    expect(m.audit.mock.calls.map((call) => (call as unknown as [unknown, { kind: string }])[1].kind)).toEqual(["forgejo.release_published", "forgejo.release_deleted"]);
    expect(s.calls.some((call) => call.method === "DELETE" && call.path.includes("/tags/"))).toBe(false);
    expect(await changeReleaseFromV19({ ...base, id: 6, action: "delete", fetchImpl: s.fetchImpl })).toEqual({ ok: false, error: "release_not_found" });
  });
  it("reports a refused write as a conflict", async () => {
    const s = server({ [`${R}/tags`]: () => json([]), [`${R}/releases`]: () => json([]), [`POST ${R}/releases`]: () => new Response("{}", { status: 409 }) });
    expect(await createReleaseFromV19({ ...base, tag: "v3.0.0", target: A, name: "", body: "", draft: false, prerelease: false, fetchImpl: s.fetchImpl })).toEqual({ ok: false, error: "forgejo_conflict" });
    expect(m.audit).not.toHaveBeenCalled();
  });
});

describe("release tags only through V19", () => {
  const routes = (aheadOfMain: number, protections: unknown[] = []) => ({
    [R]: () => json(repo),
    [`${R}/tags`]: () => json([tag("v1.0.0", A)]),
    [`${R}/releases`]: () => json([]),
    [`${R}/commits`]: () => json([commitRow(B, "2026-12-01T00:00:00Z", "lee")]),
    [`${R}/compare/main...${B}`]: () => json({ total_commits: aheadOfMain, commits: [] }),
    [`${R}/tag_protections`]: () => json(protections),
    ["/api/v1/user"]: () => json({ login: "v19bot" }),
    [`POST ${R}/tag_protections`]: (_u: URL, body: unknown) => json({ id: 3, ...(body as object) }, 201),
    [`POST ${R}/tags`]: () => json(tag("v1.1.0", B), 201),
    [`POST ${R}/releases`]: (_u: URL, body: unknown) => json(release(5, (body as { tag_name: string }).tag_name), 201),
  });

  it("tags merged code, makes sure the server protects the pattern and records it", async () => {
    m.envTags = ["prod", "merge:release-tags:v*"];
    const s = server(routes(0));
    expect(await createTagFromV19({ ...base, tag: "v1.1.0", target: B, message: "", fetchImpl: s.fetchImpl })).toEqual({ ok: true, sha: B });
    expect(s.calls.find((call) => call.method === "POST" && call.path.endsWith("/tag_protections"))?.body).toEqual({ name_pattern: "v*", whitelist_usernames: ["v19bot"] });
    expect(m.audit).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ kind: "forgejo.tag_protection_added" }));
    expect(m.audit).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ kind: "forgejo.tag_created", detailJson: expect.objectContaining({ releaseTagPattern: "v*" }) }));
  });

  it("refuses a release tag on a commit that isn't on the default branch, without writing", async () => {
    m.envTags = ["merge:release-tags:v*"];
    const s = server(routes(2));
    expect(await createTagFromV19({ ...base, tag: "v1.1.0", target: B, message: "", fetchImpl: s.fetchImpl })).toEqual({ ok: false, error: "release_tag_unmerged" });
    expect(await createReleaseFromV19({ ...base, tag: "v1.1.0", target: "feature", name: "", body: "", draft: false, prerelease: false, fetchImpl: s.fetchImpl })).toEqual({ ok: false, error: "release_tag_unmerged" });
    expect(s.calls.some((call) => call.method === "POST")).toBe(false);
  });

  it("leaves other tags alone and lets a release reuse an existing tag", async () => {
    m.envTags = ["merge:release-tags:v*"];
    const s = server(routes(2));
    expect(await createTagFromV19({ ...base, tag: "nightly-7", target: B, message: "", fetchImpl: s.fetchImpl })).toEqual({ ok: true, sha: B });
    expect(await createReleaseFromV19({ ...base, tag: "v1.0.0", target: "main", name: "", body: "", draft: false, prerelease: false, fetchImpl: s.fetchImpl })).toEqual({ ok: true, id: 5 });
    expect(s.calls.some((call) => call.path.includes("/compare/"))).toBe(false);
  });

  it("refuses when it can't read the rule or the branch", async () => {
    m.policiesFail = true;
    const s = server(routes(0));
    expect(await createTagFromV19({ ...base, tag: "anything", target: B, message: "", fetchImpl: s.fetchImpl })).toEqual({ ok: false, error: "release_tags_unverifiable" });
    m.policiesFail = false;
    m.envTags = ["merge:release-tags:v*"];
    const noCompare = server({ ...routes(0), [`${R}/compare/main...${B}`]: () => new Response(null, { status: 404 }) });
    expect(await createTagFromV19({ ...base, tag: "v1.1.0", target: B, message: "", fetchImpl: noCompare.fetchImpl })).toEqual({ ok: false, error: "release_tags_unverifiable" });
    expect(noCompare.calls.some((call) => call.method === "POST")).toBe(false);
  });
});
