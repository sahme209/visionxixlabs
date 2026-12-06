import { beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));

const m = vi.hoisted(() => ({
  repoFind: vi.fn(async (args: { where: { provider: string } }): Promise<unknown> => (args.where.provider === "github" ? { id: "gh-repo" } : null)),
  repoFindMany: vi.fn(async (): Promise<unknown[]> => [{ remoteOwner: "acme", remoteName: "app" }]),
  repoCreate: vi.fn(async (): Promise<unknown> => ({ id: "fj-repo" })),
  policyCount: vi.fn(async () => 2),
  policyFindMany: vi.fn(async (): Promise<unknown[]> => [
    { id: "p1", repositoryId: "gh-repo", createdAt: new Date(), updatedAt: new Date(), organizationId: "o", environmentId: "env-prod", branchPattern: "main", enabled: true },
  ]),
  policyUpsert: vi.fn(async (): Promise<unknown> => ({ id: "p2" })),
  token: vi.fn(async (): Promise<unknown> => ({ ok: true, token: "ghs_installation" })),
  credential: vi.fn(async (): Promise<unknown> => ({ baseUrl: "https://code.example.com", token: "fj" })),
  governance: vi.fn(async () => undefined),
  audit: vi.fn(async () => undefined),
}));
vi.mock("@/lib/db", () => {
  const tx = {
    repository: { findFirst: m.repoFind, create: m.repoCreate },
    branchEnvironmentPolicy: { findMany: m.policyFindMany, upsert: m.policyUpsert },
  };
  return { prisma: {
    repository: { findFirst: m.repoFind, findMany: m.repoFindMany },
    branchEnvironmentPolicy: { count: m.policyCount },
    $transaction: async (fn: (t: typeof tx) => unknown) => fn(tx),
  } };
});
vi.mock("@/lib/connectors/github/resolveTenantScopedToken", () => ({ resolveTenantScopedToken: m.token }));
vi.mock("../forgejoConnection", () => ({ loadForgejoCredential: m.credential }));
vi.mock("@/lib/governance/intelligence/enrollmentMetadata", () => ({ assertNoGovernanceEnrollmentForMutation: m.governance }));
vi.mock("@/lib/releaseops/auditEventResponder", () => ({ appendAuditEvent: m.audit }));

import { listMovableRepositories, planRepoMove, runRepoMove } from "../repoMoveRun";

interface World {
  copyExists: boolean;
  copyBranches: Record<string, string>;
  ghBranches: Record<string, string>;
  ghTags: Record<string, string>;
  workflows: Record<string, string>;
  migrateStatus?: number;
  migrateHangs?: boolean;
  calls: Array<{ method: string; path: string; body?: unknown; auth: string | null }>;
}

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

function server(over: Partial<World> = {}) {
  const w: World = { copyExists: false, copyBranches: { main: "a1" }, ghBranches: { main: "a1" }, ghTags: { v1: "t1" }, workflows: { "ci.yml": "jobs:\n  a:\n    runs-on: ubuntu-latest\n" }, calls: [], ...over };
  const fetchImpl = (async (input: string | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    const method = init?.method ?? "GET";
    const body = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
    const auth = new Headers(init?.headers).get("authorization");
    w.calls.push({ method, path: url.pathname, body, auth });
    if (url.host === "api.github.com") {
      if (url.pathname === "/repos/acme/app") return json({ full_name: "acme/app", private: true, archived: false, default_branch: "main", size: 2048, has_wiki: false, open_issues_count: 4, description: "App", clone_url: "https://github.com/acme/app.git" });
      if (url.pathname === "/repos/acme/app/contents/.github/workflows") return json(Object.keys(w.workflows).map((name) => ({ name, path: `.github/workflows/${name}`, type: "file" })));
      const wf = /^\/repos\/acme\/app\/contents\/\.github\/workflows\/(.+)$/.exec(url.pathname);
      if (wf) return json({ content: Buffer.from(w.workflows[wf[1]!] ?? "").toString("base64"), encoding: "base64" });
      if (url.pathname === "/repos/acme/app/branches") return json(Object.entries(w.ghBranches).map(([name, sha]) => ({ name, commit: { sha } })));
      if (url.pathname === "/repos/acme/app/tags") return json(Object.entries(w.ghTags).map(([name, sha]) => ({ name, commit: { sha } })));
      return json({}, 404);
    }
    if (url.pathname === "/api/v1/version") return json({ version: "11.0.0+forgejo" });
    if (url.pathname === "/api/v1/user") return json({ login: "dana", id: 1 });
    if (url.pathname === "/api/v1/repos/migrate") {
      if (w.migrateHangs) return new Promise<Response>((_r, reject) => init?.signal?.addEventListener("abort", () => reject(new Error("read_aborted"))));
      if (w.migrateStatus) return json({ message: "no" }, w.migrateStatus);
      w.copyExists = true;
      return json({ full_name: `${body.repo_owner}/${body.repo_name}` }, 201);
    }
    const repo = /^\/api\/v1\/repos\/([^/]+)\/([^/]+)(\/.*)?$/.exec(url.pathname);
    if (repo) {
      const rest = repo[3] ?? "";
      if (!w.copyExists) return json({ message: "not found" }, 404);
      if (rest === "") return json({ full_name: `${repo[1]}/${repo[2]}`, html_url: `https://code.example.com/${repo[1]}/${repo[2]}`, default_branch: "main" });
      if (rest === "/branches") return json(Object.entries(w.copyBranches).map(([name, id]) => ({ name, commit: { id } })));
      if (rest === "/tags") return json(Object.entries(w.ghTags).map(([name, sha]) => ({ name, commit: { sha } })));
      if (rest === "/branch_protections" || rest === "/push_mirrors") return json({}, 201);
    }
    return json({ message: "unexpected" }, 500);
  }) as unknown as typeof fetch;
  return { w, fetchImpl };
}

const base = { organizationId: "o", userId: "u", owner: "acme", name: "app", now: new Date("2026-12-06T10:00:00Z") };
const MIRROR_TOKEN = "github_pat_" + "x".repeat(30);

beforeEach(() => { vi.clearAllMocks(); });

describe("listMovableRepositories", () => {
  it("lists the workspace's registered GitHub repositories", async () => {
    expect(await listMovableRepositories("o")).toEqual(["acme/app"]);
    expect(m.repoFindMany).toHaveBeenCalledWith(expect.objectContaining({ where: { organizationId: "o", provider: "github" } }));
  });
});

describe("planRepoMove", () => {
  it("defaults a rehearsal to the server login and a dated name, and reads CI from the workflows", async () => {
    const { fetchImpl } = server();
    const r = await planRepoMove({ ...base, mode: "rehearsal", fetchImpl });
    if (!r.ok) throw new Error(r.error);
    expect(r.plan.target).toEqual({ owner: "dana", name: "app-rehearsal-20261206" });
    expect(r.plan.readiness.canStart).toBe(true);
    expect(r.plan.readiness.items.find((i) => i.id === "ci")?.state).toBe("ready");
  });

  it("refuses repositories that aren't registered, and reports a missing server as blocked", async () => {
    const { fetchImpl } = server();
    m.repoFind.mockResolvedValueOnce(null);
    expect(await planRepoMove({ ...base, mode: "move", fetchImpl })).toEqual({ ok: false, error: "repository_not_registered" });
    m.credential.mockResolvedValueOnce(null);
    const r = await planRepoMove({ ...base, mode: "move", fetchImpl });
    expect(r.ok && r.plan.readiness.canStart).toBe(false);
  });

  it("blocks moving a repository on the do-not-move list, but still lets it be rehearsed", async () => {
    const { fetchImpl } = server();
    vi.stubEnv("V19_CODE_MOVE_LOCKED_REPOS", "Acme/App");
    try {
      const move = await planRepoMove({ ...base, mode: "move", fetchImpl });
      expect(move.ok && move.plan.readiness.items.find((i) => i.id === "locked")?.state).toBe("blocked");
      expect(await runRepoMove({ ...base, mode: "move", githubMirrorToken: MIRROR_TOKEN, fetchImpl })).toEqual({ ok: false, error: "not_ready" });
      const rehearsal = await planRepoMove({ ...base, mode: "rehearsal", fetchImpl });
      expect(rehearsal.ok && rehearsal.plan.readiness.canStart).toBe(true);
    } finally {
      vi.unstubAllEnvs();
    }
  });
});

describe("runRepoMove", () => {
  it("rehearses: copies with GitHub's token for this copy only, checks every ref and changes nothing else", async () => {
    const { w, fetchImpl } = server();
    const r = await runRepoMove({ ...base, mode: "rehearsal", fetchImpl });
    if (!r.ok) throw new Error(r.error);
    expect(r.result).toMatchObject({ target: { owner: "dana", name: "app-rehearsal-20261206" }, url: "https://code.example.com/dana/app-rehearsal-20261206", comparison: { matches: true } });
    const migrate = w.calls.find((c) => c.path === "/api/v1/repos/migrate");
    expect(migrate?.body).toMatchObject({ auth_token: "ghs_installation", mirror: false, repo_owner: "dana", repo_name: "app-rehearsal-20261206" });
    expect(w.calls.some((c) => c.path.endsWith("/branch_protections") || c.path.endsWith("/push_mirrors"))).toBe(false);
    expect(w.calls.filter((c) => c.method !== "GET" && !c.path.startsWith("/api/v1/"))).toEqual([]);
    expect(m.repoCreate).not.toHaveBeenCalled();
    expect(m.audit).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ kind: "code.repo_move_rehearsed", actorUserId: "u" }));
  });

  it("moves: protects the branch, registers the copy with the same deploy rules and adds the push mirror", async () => {
    const { w, fetchImpl } = server();
    const r = await runRepoMove({ ...base, mode: "move", githubMirrorToken: MIRROR_TOKEN, fetchImpl });
    if (!r.ok) throw new Error(r.error);
    expect(r.result).toMatchObject({ target: { owner: "dana", name: "app" }, protectedBranch: "main", registeredRepositoryId: "fj-repo", rulesCopied: 1, pushMirror: true });
    expect(w.calls.find((c) => c.path === "/api/v1/repos/dana/app/branch_protections")?.body).toMatchObject({ status_check_contexts: ["v19/merge-check"], enable_push: false });
    expect(w.calls.find((c) => c.path === "/api/v1/repos/dana/app/push_mirrors")?.body).toMatchObject({ remote_address: "https://github.com/acme/app.git", remote_password: MIRROR_TOKEN });
    expect(m.repoCreate).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ provider: "forgejo", remoteOwner: "dana", remoteName: "app", protectedBranches: ["main"] }) }));
    expect(m.policyUpsert).toHaveBeenCalledWith(expect.objectContaining({ create: expect.objectContaining({ repositoryId: "fj-repo", environmentId: "env-prod", branchPattern: "main" }) }));
    const moved = (m.audit.mock.calls as unknown as Array<[unknown, { kind: string; detailJson: Record<string, unknown> }]>).find((c) => c[1].kind === "code.repo_moved");
    expect(JSON.stringify(moved?.[1].detailJson)).not.toContain(MIRROR_TOKEN);
  });

  it("needs a GitHub token for the mirror before a move starts, and stops when Governance holds changes", async () => {
    const { w, fetchImpl } = server();
    expect(await runRepoMove({ ...base, mode: "move", githubMirrorToken: "short", fetchImpl })).toEqual({ ok: false, error: "github_token_required" });
    m.governance.mockRejectedValueOnce(new Error("enrolled"));
    expect(await runRepoMove({ ...base, mode: "move", githubMirrorToken: MIRROR_TOKEN, fetchImpl })).toEqual({ ok: false, error: "governance_enrolled" });
    expect(w.calls.some((c) => c.path === "/api/v1/repos/migrate")).toBe(false);
  });

  it("won't start on a name that's taken, and maps server refusals", async () => {
    const taken = server({ copyExists: true });
    expect(await runRepoMove({ ...base, mode: "rehearsal", fetchImpl: taken.fetchImpl })).toEqual({ ok: false, error: "not_ready" });
    const denied = server({ migrateStatus: 403 });
    expect(await runRepoMove({ ...base, mode: "rehearsal", fetchImpl: denied.fetchImpl })).toEqual({ ok: false, error: "forgejo_write_denied" });
  });

  it("reports a copy that doesn't match GitHub, and doesn't protect or mirror it", async () => {
    const { w, fetchImpl } = server({ copyBranches: { main: "old" }, ghBranches: { main: "a1", dev: "b1" } });
    const r = await runRepoMove({ ...base, mode: "move", githubMirrorToken: MIRROR_TOKEN, fetchImpl });
    expect(r).toMatchObject({ ok: false, error: "copy_differs", comparison: { branches: { missing: ["dev"], different: ["main"] } } });
    expect(w.calls.some((c) => c.path.endsWith("/branch_protections"))).toBe(false);
    expect(m.repoCreate).not.toHaveBeenCalled();
  });

  it("checks an existing copy without copying again", async () => {
    const { w, fetchImpl } = server({ copyExists: true });
    const r = await runRepoMove({ ...base, mode: "rehearsal", verifyOnly: true, fetchImpl });
    expect(r.ok).toBe(true);
    expect(w.calls.some((c) => c.path === "/api/v1/repos/migrate")).toBe(false);
    const missing = server();
    expect(await runRepoMove({ ...base, mode: "rehearsal", verifyOnly: true, fetchImpl: missing.fetchImpl })).toEqual({ ok: false, error: "copy_not_found" });
  });
});
