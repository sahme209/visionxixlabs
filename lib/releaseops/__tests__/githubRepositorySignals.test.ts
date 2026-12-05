import { describe, expect, it } from "vitest";
import { classifyLiveProtection, readGithubRepositorySignals, type GithubGet } from "../githubRepositorySignals";

const SHA = "a".repeat(40);

function fake(routes: Record<string, { ok: true; body: unknown } | { ok: false; status: number }>): GithubGet & { calls: string[] } {
  const calls: string[] = [];
  const get = (async (path: string) => {
    calls.push(path);
    const key = Object.keys(routes).find((k) => path.includes(k));
    return key ? routes[key] : { ok: false, status: 404 };
  }) as GithubGet & { calls: string[] };
  get.calls = calls;
  return get;
}

const healthy = {
  "/actions/runs": { ok: true as const, body: { total_count: 412, workflow_runs: [{ name: "CI", status: "completed", conclusion: "failure", run_started_at: "2026-12-05T10:00:00Z", head_sha: SHA }] } },
  "/pulls?state=open": { ok: true as const, body: [{ number: 1 }, { number: 2 }, { number: 3 }] },
  "/branches/main": { ok: true as const, body: { name: "main", protected: true } },
  "/contents/.github": { ok: true as const, body: [{ name: "CODEOWNERS" }, { name: "pull_request_template.md" }, { name: "workflows" }] },
  "/contents": { ok: true as const, body: [{ name: "README.md" }] },
};

describe("readGithubRepositorySignals", () => {
  it("reads the latest run, open pull requests and protection", async () => {
    const s = await readGithubRepositorySignals({ get: fake(healthy), owner: "sahme209", repo: "visionxixlabs", defaultBranch: "main" });
    expect(s.workflow).toEqual({ status: "live", value: { totalRuns: 412, latest: { name: "CI", state: "completed", conclusion: "failure", startedAtIso: "2026-12-05T10:00:00.000Z", commitSha: SHA } } });
    expect(s.pullRequests).toEqual({ status: "live", value: { open: 3, capped: false } });
    expect(s.protection).toEqual({ status: "live", value: { defaultBranchProtected: true, codeownersPresent: true, prTemplatePresent: true } });
  });

  it("a repository with no runs reads as live with no latest run, not as an error", async () => {
    const s = await readGithubRepositorySignals({ get: fake({ ...healthy, "/actions/runs": { ok: true, body: { total_count: 0, workflow_runs: [] } } }), owner: "o", repo: "r", defaultBranch: "main" });
    expect(s.workflow).toEqual({ status: "live", value: { latest: null, totalRuns: 0 } });
  });

  it("a missing .github folder is normal, not a failure", async () => {
    const s = await readGithubRepositorySignals({ get: fake({ ...healthy, "/contents/.github": { ok: false, status: 404 } }), owner: "o", repo: "r", defaultBranch: "main" });
    expect(s.protection).toEqual({ status: "live", value: { defaultBranchProtected: true, codeownersPresent: false, prTemplatePresent: false } });
  });

  it("a 403 on Actions says which permission and how to fix it", async () => {
    const s = await readGithubRepositorySignals({ get: fake({ ...healthy, "/actions/runs": { ok: false, status: 403 } }), owner: "o", repo: "r", defaultBranch: "main" });
    expect(s.workflow.status).toBe("unavailable");
    if (s.workflow.status !== "unavailable") throw new Error();
    expect(s.workflow.issue.code).toBe("permission_missing");
    expect(s.workflow.issue.reason).toContain("Actions");
    expect(s.workflow.issue.fix).toContain("GitHub Apps");
    expect(s.pullRequests.status).toBe("live");
  });

  it("GitHub timing out is unavailable with a retry hint, never zero", async () => {
    const s = await readGithubRepositorySignals({ get: fake({ ...healthy, "/pulls?state=open": { ok: false, status: 0 } }), owner: "o", repo: "r", defaultBranch: "main" });
    expect(s.pullRequests).toMatchObject({ status: "unavailable", issue: { code: "github_unavailable" } });
  });

  it("flags a full page of open pull requests as capped", async () => {
    const s = await readGithubRepositorySignals({ get: fake({ ...healthy, "/pulls?state=open": { ok: true, body: Array.from({ length: 100 }, (_, i) => ({ number: i })) } }), owner: "o", repo: "r", defaultBranch: "main" });
    expect(s.pullRequests).toEqual({ status: "live", value: { open: 100, capped: true } });
  });

  it("protection is unavailable when the branch can't be read", async () => {
    const s = await readGithubRepositorySignals({ get: fake({ ...healthy, "/branches/main": { ok: false, status: 404 } }), owner: "o", repo: "r", defaultBranch: "main" });
    expect(s.protection).toMatchObject({ status: "unavailable", issue: { code: "repository_not_found" } });
  });

  it("encodes the branch name in the path", async () => {
    const get = fake(healthy);
    await readGithubRepositorySignals({ get, owner: "o", repo: "r", defaultBranch: "release/1.0" });
    expect(get.calls).toContain("/repos/o/r/branches/release%2F1.0");
  });
});

describe("classifyLiveProtection", () => {
  it("matches the recorded rule", () => {
    expect(classifyLiveProtection({ defaultBranchProtected: false, codeownersPresent: true, prTemplatePresent: true })).toBe("none");
    expect(classifyLiveProtection({ defaultBranchProtected: true, codeownersPresent: true, prTemplatePresent: false })).toBe("weak");
    expect(classifyLiveProtection({ defaultBranchProtected: true, codeownersPresent: true, prTemplatePresent: true })).toBe("strong");
  });
});
