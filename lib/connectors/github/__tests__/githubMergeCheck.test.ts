// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { checkRunState, createGithubMergeCheckClient } from "../githubMergeCheckClient";
import { mergeCheckTarget } from "../githubMergeCheckWebhook";
import { evaluatePull, runMergeChecks } from "@/lib/integrations/forgejo/forgejoMergeCheckClient";

const SHA = "a".repeat(40);
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const pull = { number: 7, title: "Fix login CHG12345", body: "", html_url: "https://github.com/acme/app/pull/7", state: "open", draft: false, user: { login: "dana" }, head: { sha: SHA, ref: "fix", repo: { full_name: "acme/app" } }, base: { ref: "main" }, labels: [] };

function fakeGithub(routes: Record<string, unknown>, posts: Array<{ url: string; body: unknown }> = []) {
  return vi.fn(async (input: URL | string, init?: RequestInit) => {
    const url = new URL(String(input));
    if (init?.method === "POST") { posts.push({ url: url.pathname, body: JSON.parse(String(init.body)) }); return new Response("{}", { status: 201 }); }
    const key = Object.keys(routes).sort((a, b) => b.length - a.length).find((k) => url.pathname.endsWith(k));
    return key ? json(routes[key]) : new Response("missing", { status: 404 });
  }) as unknown as typeof fetch;
}

const rule = { branchPattern: "main", environmentName: "production", requireChangeTicket: false, requireTestsPassing: true, requiredCheckNames: ["test"] };

describe("GitHub merge check client", () => {
  it("maps check runs and reviews into the merge check's terms", () => {
    expect(checkRunState("in_progress", null)).toBe("pending");
    expect(checkRunState("completed", "skipped")).toBe("success");
    expect(checkRunState("completed", "timed_out")).toBe("failure");
  });

  it("passes an approved pull request with green checks and posts v19/merge-check", async () => {
    const posts: Array<{ url: string; body: unknown }> = [];
    const fetchImpl = fakeGithub({
      "/pulls": [pull],
      "/pulls/7/reviews": [{ user: { login: "sam" }, state: "APPROVED", commit_id: SHA }],
      [`/commits/${SHA}/status`]: { statuses: [] },
      [`/commits/${SHA}/check-runs`]: { check_runs: [{ name: "test", status: "completed", conclusion: "success" }] },
      "/pulls/7/commits": [{ author: { login: "dana" }, committer: { login: "web-flow" }, commit: { author: { email: "dana@acme.test" }, committer: { email: "noreply@github.com" } } }],
    }, posts);
    const client = createGithubMergeCheckClient("t", { owner: "acme", name: "app" }, { fetchImpl });
    const outcomes = await runMergeChecks(client, [rule], "https://v19.test/pr");
    expect(outcomes[0]).toMatchObject({ number: 7, result: "posted", verdict: { state: "success", environments: ["production"] } });
    expect(posts[0]).toEqual({ url: `/repos/acme/app/statuses/${SHA}`, body: expect.objectContaining({ state: "success", context: "v19/merge-check", target_url: "https://v19.test/pr" }) });
  });

  it("doesn't count an approval from someone who pushed a commit, and waits on running checks", async () => {
    const fetchImpl = fakeGithub({
      "/pulls/7": pull,
      "/pulls/7/reviews": [{ user: { login: "lee" }, state: "APPROVED", commit_id: SHA }],
      [`/commits/${SHA}/status`]: { statuses: [] },
      [`/commits/${SHA}/check-runs`]: { check_runs: [{ name: "test", status: "in_progress", conclusion: null }] },
      "/pulls/7/commits": [{ author: { login: "lee" }, committer: { login: "lee" }, commit: {} }],
    });
    const client = createGithubMergeCheckClient("t", { owner: "acme", name: "app" }, { fetchImpl });
    const found = await client.getPullRequest(7);
    const { verdict } = await evaluatePull(client, found!, [rule]);
    expect(verdict.state).toBe("pending");
    expect(verdict.reasons).toEqual(expect.arrayContaining(["approval_from_contributor", "tests_pending"]));
  });

  it("counts an approval given in V19 and treats a change request on GitHub as blocking", async () => {
    const fetchImpl = fakeGithub({
      "/pulls/7/reviews": [{ user: { login: "kim" }, state: "CHANGES_REQUESTED", commit_id: SHA }],
      [`/commits/${SHA}/status`]: { statuses: [{ context: "test", state: "success" }] },
      [`/commits/${SHA}/check-runs`]: { check_runs: [] },
      "/pulls/7/commits": [],
    });
    const client = createGithubMergeCheckClient("t", { owner: "acme", name: "app" }, { fetchImpl });
    const base = { number: 7, title: "x", body: "", htmlUrl: "", authorLogin: "dana", authorEmail: "", open: true, headSha: SHA, targetBranch: "main", labels: [] };
    expect((await evaluatePull(client, base, [rule], { v19ApprovedEnvironments: async () => ["production"] })).verdict.reasons).toEqual(["changes_requested"]);
  });

  it("reports a missing statuses permission distinctly, and a bad token as auth failure", async () => {
    const denied = vi.fn(async () => new Response("", { status: 403 })) as unknown as typeof fetch;
    const client = createGithubMergeCheckClient("t", { owner: "acme", name: "app" }, { fetchImpl: denied });
    await expect(client.postStatus(SHA, { state: "success", description: "ok", reasons: [], environments: [] }, "https://v19.test")).rejects.toThrow("github_status_write_denied");
    const unauthorized = vi.fn(async () => new Response("", { status: 401 })) as unknown as typeof fetch;
    await expect(createGithubMergeCheckClient("t", { owner: "acme", name: "app" }, { fetchImpl: unauthorized }).listOpenPullRequests()).rejects.toThrow("github_auth_failed");
  });

  it("fails closed on more than 250 commits", async () => {
    const page = Array.from({ length: 100 }, () => ({ author: { login: "dana" }, committer: { login: "dana" }, commit: {} }));
    const client = createGithubMergeCheckClient("t", { owner: "acme", name: "app" }, { fetchImpl: fakeGithub({ "/pulls/7/commits": page }) });
    expect((await client.listCommitContributors(7)).complete).toBe(false);
  });

  it("refuses repository names that could escape the path", () => {
    expect(() => createGithubMergeCheckClient("t", { owner: "acme", name: "../x/y" })).toThrow("github_repository_invalid");
  });
});

describe("mergeCheckTarget", () => {
  const repository = { name: "app", owner: { login: "acme" } };
  it("re-checks the pull request a delivery changed", () => {
    expect(mergeCheckTarget("pull_request", { action: "synchronize", repository, pull_request: { number: 7 } })).toEqual({ owner: "acme", name: "app", numbers: [7], commitSha: null });
    expect(mergeCheckTarget("pull_request_review", { action: "submitted", repository, pull_request: { number: 7 } })?.numbers).toEqual([7]);
    expect(mergeCheckTarget("check_suite", { action: "completed", repository, check_suite: { head_sha: SHA, pull_requests: [{ number: 7 }] } })?.numbers).toEqual([7]);
    expect(mergeCheckTarget("status", { state: "success", context: "ci/test", sha: SHA, repository })).toEqual({ owner: "acme", name: "app", numbers: [], commitSha: SHA });
  });
  it("ignores V19's own status, closed pull requests and unrelated events", () => {
    expect(mergeCheckTarget("status", { state: "success", context: "v19/merge-check", sha: SHA, repository })).toBeNull();
    expect(mergeCheckTarget("pull_request", { action: "closed", repository, pull_request: { number: 7 } })).toBeNull();
    expect(mergeCheckTarget("push", { repository })).toBeNull();
    expect(mergeCheckTarget("pull_request", { action: "opened", repository: { name: "../x", owner: { login: "acme" } }, pull_request: { number: 7 } })).toBeNull();
  });
});
