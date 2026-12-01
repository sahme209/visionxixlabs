import { describe, expect, it, vi } from "vitest";
import { createForgejoFetcher, normalizeForgejoRunStatus } from "../forgejoFetcher";

const repository = { owner: "acme", name: "checkout" };
const baseUrl = "https://git.example.test";
const sha = "b".repeat(40);
const at = "2026-12-01T01:00:00Z";

function reader(fetchImpl: typeof fetch) {
  return createForgejoFetcher({ baseUrl, token: "synthetic-token", repository, fetchImpl });
}

describe("createForgejoFetcher", () => {
  it("reads pulls, releases (resolving tags) and runs from the one repository", async () => {
    const transport = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json([{
        number: 4, title: "Retry", state: "closed", merged: true, merged_at: at, merged_by: { login: "rev" },
        head: { ref: "feat", sha }, base: { ref: "main" }, html_url: `${baseUrl}/acme/checkout/pulls/4`,
        labels: [{ name: "PAY-1" }],
      }]))
      .mockResolvedValueOnce(Response.json([{ tag_name: "v1.0.0", published_at: at, author: { login: "rel" } }]))
      .mockResolvedValueOnce(Response.json({ name: "v1.0.0", commit: { sha } }))
      .mockResolvedValueOnce(Response.json({ total_count: 1, workflow_runs: [{
        id: 9, path: ".forgejo/workflows/deploy.yml", display_title: "Deploy", head_sha: sha,
        head_branch: "main", status: "completed", conclusion: "success", html_url: `${baseUrl}/acme/checkout/actions/runs/9`,
      }] }));
    const client = reader(transport);
    expect(await client.listPullRequests(repository, {})).toMatchObject([{ number: 4, merged: true, head: { sha } }]);
    expect(await client.listReleases(repository, {})).toMatchObject([{ tag_name: "v1.0.0", commitSha: sha }]);
    expect(await client.listActionRuns(repository, {})).toMatchObject([{ id: 9, status: "success", name: "Deploy" }]);

    const urls = transport.mock.calls.map(([url]) => new URL(String(url)));
    expect(urls.map((u) => u.pathname)).toEqual([
      "/api/v1/repos/acme/checkout/pulls",
      "/api/v1/repos/acme/checkout/releases",
      "/api/v1/repos/acme/checkout/tags/v1.0.0",
      "/api/v1/repos/acme/checkout/actions/runs",
    ]);
    expect(urls.every((u) => u.origin === baseUrl)).toBe(true);
    for (const [, init] of transport.mock.calls) {
      expect(init).toMatchObject({
        method: "GET", redirect: "error", credentials: "omit", cache: "no-store",
        headers: { Authorization: "token synthetic-token" },
      });
    }
  });

  it("refuses bad configuration and other repositories before any request", async () => {
    const transport = vi.fn<typeof fetch>();
    expect(() => createForgejoFetcher({ baseUrl: "http://git.example.test", token: "t", repository, fetchImpl: transport })).toThrow();
    expect(() => createForgejoFetcher({ baseUrl: `${baseUrl}/sub`, token: "t", repository, fetchImpl: transport })).toThrow();
    expect(() => createForgejoFetcher({ baseUrl, token: "", repository, fetchImpl: transport })).toThrow();
    expect(() => createForgejoFetcher({ baseUrl, token: "t", repository: { owner: "../x", name: "y" }, fetchImpl: transport })).toThrow();
    await expect(reader(transport).listPullRequests({ owner: "other", name: "checkout" }, {}))
      .rejects.toThrow("forgejo_read_not_authorized");
    await expect(reader(transport).listPullRequests(repository, { perPage: 51 })).rejects.toThrow("forgejo_read_not_authorized");
    expect(transport).not.toHaveBeenCalled();
  });

  it("refuses partial pages instead of reporting an incomplete list", async () => {
    const page = () => Response.json([], { headers: { link: `<${baseUrl}/api/v1/x?page=2>; rel="next"` } });
    await expect(reader(vi.fn<typeof fetch>().mockResolvedValueOnce(page())).listPullRequests(repository, {}))
      .rejects.toThrow("forgejo_read_incomplete");
    const counted = Response.json([], { headers: { "x-total-count": "120" } });
    await expect(reader(vi.fn<typeof fetch>().mockResolvedValueOnce(counted)).listPullRequests(repository, {}))
      .rejects.toThrow("forgejo_read_incomplete");
    const runs = Response.json({ total_count: 5, workflow_runs: [] });
    await expect(reader(vi.fn<typeof fetch>().mockResolvedValueOnce(runs)).listActionRuns(repository, {}))
      .rejects.toThrow("forgejo_read_incomplete");
  });

  it("refuses links to another host, errors and non-JSON without leaking the body", async () => {
    const foreign = Response.json([{
      number: 1, title: "x", state: "open", head: { ref: "a", sha }, base: { ref: "main" },
      html_url: "https://evil.example/acme/checkout/pulls/1",
    }]);
    await expect(reader(vi.fn<typeof fetch>().mockResolvedValueOnce(foreign)).listPullRequests(repository, {}))
      .rejects.toThrow("forgejo_read_unavailable");
    const denied = new Response("secret details", { status: 401 });
    await expect(reader(vi.fn<typeof fetch>().mockResolvedValueOnce(denied)).listReleases(repository, {}))
      .rejects.toThrow("forgejo_read_unavailable");
    const html = new Response("<html>", { headers: { "content-type": "text/html" } });
    await expect(reader(vi.fn<typeof fetch>().mockResolvedValueOnce(html)).listActionRuns(repository, {}))
      .rejects.toThrow("forgejo_read_unavailable");
  });
});

describe("normalizeForgejoRunStatus", () => {
  it("folds GitHub-style and native states, never treating unknowns as finished", () => {
    expect(normalizeForgejoRunStatus("completed", "success")).toBe("success");
    expect(normalizeForgejoRunStatus("completed", "timed_out")).toBe("failure");
    expect(normalizeForgejoRunStatus("completed", "neutral")).toBe("unknown");
    expect(normalizeForgejoRunStatus("completed", null)).toBe("unknown");
    expect(normalizeForgejoRunStatus("completed", "action_required")).toBe("blocked");
    expect(normalizeForgejoRunStatus("in_progress", null)).toBe("running");
    expect(normalizeForgejoRunStatus("pending", null)).toBe("waiting");
    expect(normalizeForgejoRunStatus("canceled", null)).toBe("cancelled");
    expect(normalizeForgejoRunStatus("success", null)).toBe("success");
    expect(normalizeForgejoRunStatus("weird", null)).toBe("unknown");
  });
});
