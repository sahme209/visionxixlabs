import { beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));

const HEAD = "b".repeat(40);
const m = vi.hoisted(() => ({
  credential: vi.fn(async (): Promise<unknown> => ({ baseUrl: "https://code.example.com", token: "tok" })),
  repos: vi.fn(async (): Promise<unknown[]> => [{ id: "repo1", remoteOwner: "acme", remoteName: "api", remoteUrl: "https://code.example.com/acme/api.git" }]),
  policies: vi.fn(async (): Promise<unknown[]> => [{ branchPattern: "main", requireChangeTicket: false, requireTestsPassing: false, requiredCheckNames: [], requireCodeowners: false, environment: { name: "Production" } }]),
  v19: vi.fn(async (): Promise<string[]> => []),
  audit: vi.fn(async () => undefined),
}));
vi.mock("@/lib/db", () => ({ prisma: {
  repository: { findMany: m.repos },
  branchEnvironmentPolicy: { findMany: m.policies },
  deployApprovalRequest: { findMany: vi.fn(async () => []) },
  environment: { findMany: vi.fn(async () => []) },
  user: { findMany: vi.fn(async () => []) },
} }));
vi.mock("@/lib/config/env", () => ({ loadAppEnv: () => ({ appUrl: "https://visionxixlabs.com" }) }));
vi.mock("../forgejoConnection", () => ({ loadForgejoCredential: m.credential, recordForgejoCheck: vi.fn() }));
vi.mock("../forgejoMergeApprovals", () => ({ MERGE_APPROVAL_KIND: "merge", mergeApprovalSubject: (o: string, n: string) => `forgejo:${o}/${n}`, v19ApprovedEnvironmentsFor: m.v19 }));
vi.mock("@/lib/releaseops/auditEventResponder", () => ({ appendAuditEvent: m.audit }));

import { commentFromV19, loadPullReview, mergePullFromV19 } from "../forgejoCode";

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const pullJson = (over: Record<string, unknown> = {}) => ({ number: 3, title: "Add login", body: "", state: "open", merged: false, mergeable: true, html_url: "https://code.example.com/acme/api/pulls/3", user: { login: "dana", email: "dana@acme.test" }, head: { ref: "feature", sha: HEAD }, base: { ref: "main" }, labels: [], ...over });

function server(opts: { reviews?: unknown[]; pull?: Record<string, unknown>; mergeStatus?: number; openPulls?: unknown[]; updateStatus?: Record<number, number>; protections?: unknown[]; repo?: Record<string, unknown>; verification?: Record<string, unknown>; signingKey?: boolean } = {}) {
  const writes: Array<{ path: string; body: Record<string, unknown>; method?: string; search?: string }> = [];
  const fetchImpl = vi.fn(async (url: URL | string, init?: RequestInit) => {
    const parsed = new URL(String(url));
    const path = parsed.pathname;
    if (init?.method === "PATCH" || init?.method === "DELETE" || path.endsWith("/update")) {
      writes.push({ path, method: init?.method, body: init?.body ? JSON.parse(String(init.body)) : {}, ...(parsed.search ? { search: parsed.search } : {}) });
      const n = Number(path.match(/pulls\/(\d+)\/update$/)?.[1]);
      return new Response(null, { status: opts.updateStatus?.[n] ?? (init?.method === "DELETE" ? 204 : 200) });
    }
    if (init?.method === "POST") {
      writes.push({ path, body: JSON.parse(String(init.body)) });
      if (path.endsWith("/merge")) return new Response(null, { status: opts.mergeStatus ?? 200 });
      return json({ id: 42 }, 201);
    }
    if (path === "/api/v1/repos/acme/api/pulls" && opts.openPulls) return json(parsed.searchParams.get("page") === "1" ? opts.openPulls : []);
    const other = path.match(/^\/api\/v1\/repos\/acme\/api\/pulls\/(\d+)$/);
    if (other && other[1] !== "3" && opts.openPulls) return json((opts.openPulls as Array<{ number: number }>).find((p) => p.number === Number(other[1])) ?? {});
    if (path === "/api/v1/user") return json({ login: "v19-bot" });
    if (path === "/api/v1/repos/acme/api") return json({ name: "api", full_name: "acme/api", html_url: "https://code.example.com/acme/api", default_branch: "main", ...opts.repo });
    if (path === "/api/v1/repos/acme/api/branch_protections" && opts.protections) return json(opts.protections);
    if (path === "/api/v1/repos/acme/api/signing-key.gpg" && opts.signingKey) return new Response("-----BEGIN PGP PUBLIC KEY BLOCK-----\nx\n-----END PGP PUBLIC KEY BLOCK-----\n", { status: 200 });
    if (path === "/api/v1/repos/acme/api/pulls/3") return json(pullJson(opts.pull));
    if (path === "/api/v1/repos/acme/api/pulls/3/reviews") return json(opts.reviews ?? []);
    if (path === "/api/v1/repos/acme/api/pulls/3/files") return json([{ filename: "lib/auth/login.ts", status: "modified", additions: 2, deletions: 1 }]);
    if (path === "/api/v1/repos/acme/api/pulls/3/commits") return json([{ sha: HEAD, parents: [{ sha: "a".repeat(40) }], commit: { message: "Add login", author: { name: "Dana", date: "2026-12-01T00:00:00Z" }, ...(opts.verification ? { verification: opts.verification } : {}) } }]);
    if (path === "/api/v1/repos/acme/api/pulls/3.diff") return new Response("diff --git a/lib/auth/login.ts b/lib/auth/login.ts\n--- a/lib/auth/login.ts\n+++ b/lib/auth/login.ts\n@@ -1 +1,2 @@\n-old\n+new\n+const k = \"AKIAABCDEFGHIJKLMNOP\";\n", { status: 200 });
    if (path === "/api/v1/repos/acme/api/issues/3/comments") return json([{ id: 1, user: { login: "v19-bot" }, body: "**Lee** (via V19):\n\nLooks good", created_at: "2026-12-01T01:00:00Z" }]);
    if (path === `/api/v1/repos/acme/api/commits/${HEAD}/status`) return json({ statuses: [] });
    if (path.includes("/contents/")) return new Response(null, { status: 404 });
    return new Response(null, { status: 404 });
  });
  return { fetchImpl: fetchImpl as unknown as typeof fetch, writes };
}

const approved = [{ user: { login: "lee" }, state: "APPROVED", commit_id: HEAD }];
const base = { organizationId: "o", userId: "u1", userName: "Sam", repository: "acme/api", number: 3, style: "squash" as const, headSha: HEAD };

beforeEach(() => { vi.clearAllMocks(); });

describe("mergePullFromV19", () => {
  it("merges the exact head when the merge check passes, then comments and audits", async () => {
    const s = server({ reviews: approved });
    const r = await mergePullFromV19({ ...base, fetchImpl: s.fetchImpl });
    expect(r).toEqual({ ok: true, mergedSha: HEAD, environments: ["Production"], restacked: [], restackSummary: "", branchDeleted: false });
    expect(s.writes[0]).toEqual({ path: "/api/v1/repos/acme/api/pulls/3/merge", body: { Do: "squash", head_commit_id: HEAD, MergeTitleField: "Add login (#3)", delete_branch_after_merge: false } });
    expect(String(s.writes[1].body.body)).toContain("Merged in V19 by **Sam**");
    expect(m.audit).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ kind: "forgejo.pull_merged", actorUserId: "u1" }));
  });

  it("refuses before merging when the branch requires signed commits and one isn't verified", async () => {
    const s = server({ reviews: approved, protections: [{ rule_name: "main", require_signed_commits: true }], signingKey: true, verification: { verified: false, reason: "gpg.error.not_signed_commit" } });
    const r = await mergePullFromV19({ ...base, fetchImpl: s.fetchImpl });
    expect(r).toMatchObject({ ok: false, error: "unsigned_commits" });
    expect(!r.ok && r.reasons?.[0]).toContain("not signed");
    expect(s.writes.some((w) => w.path.endsWith("/merge"))).toBe(false);
  });

  it("refuses up front when the branch requires signatures and the server has no signing key", async () => {
    const s = server({ reviews: approved, protections: [{ rule_name: "main", require_signed_commits: true }], verification: { verified: true, reason: "dana / ABC", signer: { name: "dana" } } });
    const r = await mergePullFromV19({ ...base, fetchImpl: s.fetchImpl });
    expect(r).toMatchObject({ ok: false, error: "server_cannot_sign" });
    expect(s.writes.some((w) => w.path.endsWith("/merge"))).toBe(false);
  });

  it("merges a verified pull request into a branch that requires signatures when the server signs", async () => {
    const s = server({ reviews: approved, protections: [{ rule_name: "main", require_signed_commits: true }], signingKey: true, verification: { verified: true, reason: "dana / ABC", signer: { name: "dana" } } });
    const r = await mergePullFromV19({ ...base, fetchImpl: s.fetchImpl });
    expect(r.ok).toBe(true);
  });

  it("refuses a merge commit into a repository that keeps linear history", async () => {
    const s = server({ reviews: approved, repo: { allow_merge_commits: false, allow_rebase: true, allow_squash_merge: true } });
    const r = await mergePullFromV19({ ...base, style: "merge", fetchImpl: s.fetchImpl });
    expect(r).toMatchObject({ ok: false, error: "merge_style_not_allowed" });
    expect((await mergePullFromV19({ ...base, style: "squash", fetchImpl: s.fetchImpl })).ok).toBe(true);
  });

  it("restacks the pull requests built on the merged one, then deletes its branch", async () => {
    const child = (n: number, head: string, baseRef: string) => pullJson({ number: n, title: `Step ${n}`, html_url: `https://code.example.com/acme/api/pulls/${n}`, head: { ref: head, sha: "d".repeat(40) }, base: { ref: baseRef } });
    const s = server({ reviews: approved, openPulls: [pullJson(), child(4, "step-2", "feature"), child(5, "step-3", "step-2"), child(6, "other", "feature")], updateStatus: { 6: 409 } });
    const r = await mergePullFromV19({ ...base, deleteBranch: true, fetchImpl: s.fetchImpl });
    if (!r.ok) throw new Error(r.error);
    // Merged without deleting, so the server doesn't close #4 and #6 when their target branch goes.
    expect(s.writes[0].body.delete_branch_after_merge).toBe(false);
    expect(s.writes.filter((w) => w.method === "PATCH")).toEqual([
      { path: "/api/v1/repos/acme/api/pulls/4", method: "PATCH", body: { base: "main" } },
      { path: "/api/v1/repos/acme/api/pulls/6", method: "PATCH", body: { base: "main" } },
    ]);
    expect(s.writes.filter((w) => w.path.endsWith("/update")).map((w) => [w.path, w.search])).toEqual([["/api/v1/repos/acme/api/pulls/4/update", "?style=merge"], ["/api/v1/repos/acme/api/pulls/6/update", "?style=merge"]]);
    expect(r.restacked).toEqual([{ number: 4, ok: true, updatedSha: "d".repeat(40) }, { number: 6, ok: false, error: "has_conflicts" }]);
    expect(r.branchDeleted).toBe(true);
    expect(s.writes.find((w) => w.method === "DELETE")?.path).toBe("/api/v1/repos/acme/api/branches/feature");
    expect(r.restackSummary).toBe("#4 was stacked on #3 and now targets main, brought up to date. #6 now targets main but conflicts with it: update that branch by hand.");
    expect(m.audit).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ kind: "forgejo.pull_restacked", outcome: "error" }));
  });

  it("keeps the branch when it can't see the open pull requests", async () => {
    const s = server({ reviews: approved });
    const r = await mergePullFromV19({ ...base, deleteBranch: true, fetchImpl: s.fetchImpl });
    if (!r.ok) throw new Error(r.error);
    expect(s.writes[0].body.delete_branch_after_merge).toBe(false);
    expect(r.branchDeleted).toBe(false);
    expect(r.restackSummary).toContain("The branch feature was kept because V19 couldn't see every open pull request");
  });

  it("refuses without an approval, and never counts V19's own account", async () => {
    const s = server({ reviews: [{ user: { login: "v19-bot" }, state: "APPROVED", commit_id: HEAD }] });
    const r = await mergePullFromV19({ ...base, fetchImpl: s.fetchImpl });
    expect(r).toEqual({ ok: false, error: "merge_check_not_passing", reasons: ["approval_missing"] });
    expect(s.writes).toEqual([]);
  });

  it("counts an approval given in V19", async () => {
    m.v19.mockResolvedValueOnce(["Production"]);
    const s = server();
    expect(await mergePullFromV19({ ...base, fetchImpl: s.fetchImpl })).toMatchObject({ ok: true });
  });

  it("refuses when the head moved, the branch conflicts, or it's closed", async () => {
    expect(await mergePullFromV19({ ...base, headSha: "c".repeat(40), fetchImpl: server({ reviews: approved }).fetchImpl })).toEqual({ ok: false, error: "head_changed" });
    expect(await mergePullFromV19({ ...base, fetchImpl: server({ reviews: approved, pull: { mergeable: false } }).fetchImpl })).toEqual({ ok: false, error: "has_conflicts" });
    expect(await mergePullFromV19({ ...base, fetchImpl: server({ pull: { state: "closed" } }).fetchImpl })).toEqual({ ok: false, error: "pull_request_closed" });
  });

  it("reports the server refusing (branch protection or a race)", async () => {
    expect(await mergePullFromV19({ ...base, fetchImpl: server({ reviews: approved, mergeStatus: 405 }).fetchImpl })).toEqual({ ok: false, error: "forgejo_conflict" });
  });

  it("refuses repositories the workspace didn't register", async () => {
    expect(await mergePullFromV19({ ...base, repository: "other/repo", fetchImpl: server().fetchImpl })).toEqual({ ok: false, error: "repository_not_registered" });
    m.credential.mockResolvedValueOnce(null);
    expect(await mergePullFromV19({ ...base, fetchImpl: server().fetchImpl })).toEqual({ ok: false, error: "forgejo_not_connected" });
  });
});

describe("commentFromV19", () => {
  it("posts with the commenter's name at the top", async () => {
    const s = server();
    expect(await commentFromV19({ organizationId: "o", userId: "u1", userName: "Sam", repository: "acme/api", number: 3, body: "Please add a test", fetchImpl: s.fetchImpl })).toEqual({ ok: true, id: 42 });
    expect(s.writes[0]).toEqual({ path: "/api/v1/repos/acme/api/issues/3/comments", body: { body: "**Sam** (via V19):\n\nPlease add a test" } });
  });
});

describe("loadPullReview", () => {
  it("gathers the diff, live verdict, risk and timeline", async () => {
    const r = await loadPullReview("o", "u1", "acme", "api", 3, server({ reviews: approved }).fetchImpl);
    if (!r.ok) throw new Error(r.error);
    expect(r.data.verdict?.state).toBe("success");
    expect(r.data.environments).toEqual(["Production"]);
    expect(r.data.diff?.files[0].path).toBe("lib/auth/login.ts");
    expect(r.data.risk.level).toBe("critical");
    expect(r.data.risk.fileFlags["lib/auth/login.ts"]).toEqual(expect.arrayContaining(["auth_or_security", "possible_secret"]));
    expect(r.data.botLogin).toBe("v19-bot");
    expect(r.data.comments).toHaveLength(1);
    expect(r.data.meta?.fullName).toBe("acme/api");
  });
});
