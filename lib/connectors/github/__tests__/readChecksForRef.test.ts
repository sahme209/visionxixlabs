// Synthetic transport only; no real GitHub calls.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { readChecksForRef } from "../githubWriteClient";

const fetchMock = vi.fn();
vi.stubGlobal("fetch", fetchMock);
const json = (status: number, body: unknown) => ({ ok: status >= 200 && status < 300, status, json: async () => body, text: async () => JSON.stringify(body) }) as unknown as Response;

function route(map: Record<string, unknown>) {
  fetchMock.mockImplementation(async (url: string) => {
    const key = Object.keys(map).find((k) => url.includes(k));
    return key ? json(200, map[key]) : json(404, { message: "Not Found" });
  });
}

describe("readChecksForRef", () => {
  beforeEach(() => vi.clearAllMocks());

  it("resolves the branch, lists failures first with summaries and annotations", async () => {
    route({
      "/commits/abc123/check-runs": { total_count: 2, check_runs: [
        { id: 1, name: "lint", status: "completed", conclusion: "success", html_url: "https://github.com/a/b/runs/1", output: { title: "ok", summary: "all good", annotations_count: 0 } },
        { id: 2, name: "test", status: "completed", conclusion: "failure", html_url: "https://github.com/a/b/runs/2", output: { title: "1 failed", summary: "login.test.ts failed", text: "expected 200 got 500", annotations_count: 1 } },
      ] },
      "/commits/abc123/status": { state: "success", total_count: 0, statuses: [] },
      "/check-runs/2/annotations": [{ path: "src/login.ts", start_line: 12, annotation_level: "failure", message: "TypeError: x is undefined" }],
      "/commits/v19%2Ffix-login": { sha: "abc123" },
    });
    const result = await readChecksForRef({ owner: "a", repo: "b", ref: "v19/fix-login", installationToken: "t" });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data.sha).toBe("abc123");
    expect(result.data.state).toBe("failure");
    expect(result.data.checks[0]).toMatchObject({ name: "test", conclusion: "failure", summary: "login.test.ts failed", details: "expected 200 got 500" });
    expect(result.data.checks[0].annotations).toEqual([{ path: "src/login.ts", line: 12, level: "failure", message: "TypeError: x is undefined" }]);
    // Passing checks carry no summary text, keeping the result small.
    expect(result.data.checks[1]).toMatchObject({ name: "lint", summary: null, details: null, annotations: [] });
    expect(fetchMock.mock.calls.every(([, init]) => (init as RequestInit).method === "GET")).toBe(true);
  });

  it("reports pending while a check is still running and no_checks when there are none", async () => {
    route({
      "/commits/main": { sha: "s1" },
      "/commits/s1/check-runs": { check_runs: [{ id: 3, name: "build", status: "in_progress", conclusion: null, html_url: null }] },
      "/commits/s1/status": { state: "pending", total_count: 0, statuses: [] },
    });
    const pending = await readChecksForRef({ owner: "a", repo: "b", ref: "main", installationToken: "t" });
    expect(pending.ok && pending.data.state).toBe("pending");

    route({
      "/commits/main": { sha: "s2" },
      "/commits/s2/check-runs": { check_runs: [] },
      "/commits/s2/status": { state: "pending", total_count: 0, statuses: [] },
    });
    const none = await readChecksForRef({ owner: "a", repo: "b", ref: "main", installationToken: "t" });
    expect(none.ok && none.data.state).toBe("no_checks");
  });

  it("clips long CI output and fails cleanly for an unknown ref", async () => {
    route({
      "/commits/main": { sha: "s3" },
      "/commits/s3/check-runs": { check_runs: [{ id: 4, name: "test", status: "completed", conclusion: "failure", html_url: null, output: { summary: "x".repeat(5000) } }] },
      "/commits/s3/status": { state: "success", total_count: 0, statuses: [] },
    });
    const clipped = await readChecksForRef({ owner: "a", repo: "b", ref: "main", installationToken: "t" });
    expect(clipped.ok && clipped.data.checks[0].summary!.length).toBeLessThanOrEqual(1501);

    fetchMock.mockResolvedValue(json(422, { message: "No commit found" }));
    const missing = await readChecksForRef({ owner: "a", repo: "b", ref: "nope", installationToken: "t" });
    expect(missing.ok).toBe(false);
  });

  it("adds the log around the error for a failed GitHub Actions job, and says when it can't read one", async () => {
    const log = ["2026-12-12T09:00:00.0000000Z npm test", "2026-12-12T09:00:01.0000000Z ##[error]Tests failed: 1"].join("\n");
    fetchMock.mockImplementation(async (url: string) => {
      const routes: Record<string, unknown> = {
        "/commits/main": { sha: "s9" },
        "/commits/s9/check-runs": { check_runs: [
          { id: 41, name: "test", status: "completed", conclusion: "failure", html_url: null, app: { slug: "github-actions" }, output: { annotations_count: 0 } },
          { id: 42, name: "lint", status: "completed", conclusion: "failure", html_url: null, app: { slug: "github-actions" }, output: { annotations_count: 0 } },
          { id: 43, name: "external", status: "completed", conclusion: "failure", html_url: null, app: { slug: "circleci" }, output: { annotations_count: 0 } },
        ] },
        "/commits/s9/status": { state: "failure", total_count: 0, statuses: [] },
      };
      if (url.includes("/actions/jobs/41/logs")) return new Response(log, { status: 200 });
      if (url.includes("/actions/jobs/42/logs")) return new Response("Forbidden", { status: 403 });
      const key = Object.keys(routes).find((k) => url.includes(k));
      return key ? json(200, routes[key]) : json(404, { message: "Not Found" });
    });
    const result = await readChecksForRef({ owner: "a", repo: "b", ref: "main", installationToken: "t" });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const byName = Object.fromEntries(result.data.checks.map((check) => [check.name, check]));
    expect(byName.test.logTail).toBe("npm test\n##[error]Tests failed: 1");
    expect(byName.lint.logTail).toBeUndefined();
    expect(byName.lint.logNote).toMatch(/Actions: read/);
    expect(byName.external.logTail).toBeUndefined();
    expect(byName.external.logNote).toBeUndefined();
    expect(fetchMock.mock.calls.filter(([url]) => String(url).includes("/actions/jobs/")).length).toBe(2);
    expect(fetchMock.mock.calls.every(([, init]) => (init as RequestInit).method === "GET")).toBe(true);
  });
});
