// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ repoFindMany: vi.fn(), repoFindFirst: vi.fn(), installations: vi.fn(), token: vi.fn(), purge: vi.fn(), rules: vi.fn(), audit: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => ({ prisma: { repository: { findMany: m.repoFindMany, findFirst: m.repoFindFirst }, gitHubInstallation: { findMany: m.installations } } }));
vi.mock("@/lib/config/env", () => ({ loadAppEnv: () => ({ appUrl: "https://v19.test" }) }));
vi.mock("@/lib/releaseops/auditEventResponder", () => ({ appendAuditEvent: m.audit }));
vi.mock("../resolveTenantScopedToken", () => ({ resolveTenantScopedToken: m.token }));
vi.mock("../githubAppAuth", () => ({ purgeInstallationTokenCache: m.purge }));
vi.mock("@/lib/integrations/forgejo/forgejoMergeCheckRun", () => ({ loadMergeRules: m.rules }));
vi.mock("@/lib/integrations/forgejo/forgejoMergeApprovals", () => ({ v19ApprovedEnvironmentsForSubject: async () => [] }));

import { checkGithubPullRequest, runGithubMergeChecksForOrganization } from "../githubMergeCheckRun";

const SHA = "a".repeat(40);
const pull = { number: 7, title: "Fix", body: "", html_url: "https://github.com/acme/app/pull/7", state: "open", draft: false, user: { login: "dana" }, head: { sha: SHA, ref: "fix", repo: { full_name: "acme/app" } }, base: { ref: "main" }, labels: [] };
const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
const routes: Record<string, unknown> = {
  "/pulls": [pull], "/pulls/7": pull, "/pulls/7/reviews": [], "/pulls/7/commits": [], "/pulls/7/files": [],
  [`/commits/${SHA}/status`]: { statuses: [] }, [`/commits/${SHA}/check-runs`]: { check_runs: [] },
};

/** GitHub refuses status writes with the token minted before Commit statuses was granted, accepts them with a new one. */
function github(posts: string[]) {
  return vi.fn(async (input: URL | string, init?: RequestInit) => {
    const url = new URL(String(input));
    const auth = String((init?.headers as Record<string, string>)?.Authorization ?? (init?.headers as Record<string, string>)?.authorization ?? "");
    if (init?.method === "POST") { posts.push(auth); return new Response("{}", { status: auth.endsWith("old") ? 403 : 201 }); }
    const key = Object.keys(routes).sort((a, b) => b.length - a.length).find((k) => url.pathname.endsWith(k));
    return key ? json(routes[key]) : new Response("missing", { status: 404 });
  }) as unknown as typeof fetch;
}

beforeEach(() => {
  vi.resetAllMocks();
  m.repoFindMany.mockResolvedValue([{ id: "repo1", remoteOwner: "acme", remoteName: "app" }]);
  m.repoFindFirst.mockResolvedValue({ id: "repo1", remoteOwner: "acme", remoteName: "app" });
  m.installations.mockResolvedValue([{ githubInstallationId: "168503711" }]);
  m.token.mockResolvedValueOnce({ ok: true, token: "old" }).mockResolvedValue({ ok: true, token: "fresh" });
  m.rules.mockResolvedValue([{ branchPattern: "main", environmentName: "production", requireChangeTicket: false, requireTestsPassing: false, requiredCheckNames: [] }]);
  m.audit.mockResolvedValue(undefined);
});

describe("merge check after the App gains Commit statuses", () => {
  it("the 5-minute run drops the stale token, mints a new one once and posts", async () => {
    const posts: string[] = [];
    const results = await runGithubMergeChecksForOrganization("org", { fetchImpl: github(posts) });
    expect(m.purge).toHaveBeenCalledWith(168503711);
    expect(posts.map((a) => a.split(" ")[1])).toEqual(["old", "fresh"]);
    expect(results).toEqual([expect.objectContaining({ repository: "acme/app", ok: true, outcomes: [expect.objectContaining({ number: 7, result: "posted" })] })]);
    expect(m.audit).toHaveBeenCalledTimes(1);
  });

  it("still reports not_posted when a fresh token is refused too (permission really missing)", async () => {
    m.token.mockReset().mockResolvedValue({ ok: true, token: "old" });
    const posts: string[] = [];
    const results = await runGithubMergeChecksForOrganization("org", { fetchImpl: github(posts) });
    expect(results).toEqual([{ repository: "acme/app", ok: false, error: "github_status_write_denied" }]);
    expect(posts).toHaveLength(2);
  });

  it("checking one pull request retries the write with a fresh token", async () => {
    const posts: string[] = [];
    const r = await checkGithubPullRequest({ organizationId: "org", owner: "acme", name: "app", number: 7, fetchImpl: github(posts) });
    expect(r.ok && r.check.posted).toBe("posted");
    expect(m.purge).toHaveBeenCalledWith(168503711);
  });
});
