import { describe, expect, it, vi } from "vitest";
import { createForgejoMergeCheckClient, runMergeChecks } from "../forgejoMergeCheckClient";
import { MERGE_CHECK_CONTEXT } from "../mergeCheck";

const HEAD = "c".repeat(40);
const credential = { baseUrl: "https://code.example.com", token: "tok" };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const rule = { branchPattern: "main", environmentName: "Production", requireChangeTicket: false, requireTestsPassing: false, requiredCheckNames: [] };

function server(existing: Array<{ context: string; status: string; description: string }> = [], postStatus = 201) {
  const posts: unknown[] = [];
  const fetchImpl = vi.fn(async (url: URL | string, init?: RequestInit) => {
    const path = new URL(String(url)).pathname;
    if (init?.method === "POST") { posts.push({ path, body: JSON.parse(String(init.body)) }); return new Response(null, { status: postStatus }); }
    if (path.endsWith("/pulls")) return json([{ number: 7, title: "Fix", body: null, html_url: "https://code.example.com/acme/api/pulls/7", user: { login: "dana" }, head: { sha: HEAD }, base: { ref: "main" }, labels: [] }]);
    if (path.endsWith("/pulls/7/reviews")) return json([{ user: { login: "lee" }, state: "APPROVED", commit_id: HEAD, dismissed: false, stale: false }]);
    if (path.endsWith(`/commits/${HEAD}/status`)) return json({ state: "success", statuses: existing });
    return new Response(null, { status: 404 });
  });
  return { fetchImpl: fetchImpl as unknown as typeof fetch, posts, calls: fetchImpl };
}

describe("runMergeChecks", () => {
  it("posts v19/merge-check on each open pull request's head commit", async () => {
    const s = server();
    const client = createForgejoMergeCheckClient(credential, { owner: "acme", name: "api" }, { fetchImpl: s.fetchImpl });
    const outcomes = await runMergeChecks(client, [rule], "https://visionxixlabs.com/control/integrations/forgejo");
    expect(outcomes).toEqual([expect.objectContaining({ number: 7, result: "posted", verdict: expect.objectContaining({ state: "success" }) })]);
    expect(s.posts).toEqual([{ path: `/api/v1/repos/acme/api/statuses/${HEAD}`, body: { state: "success", context: MERGE_CHECK_CONTEXT, description: "Meets V19 rules for Production.", target_url: "https://visionxixlabs.com/control/integrations/forgejo" } }]);
    const auth = (s.calls.mock.calls[0][1] as RequestInit).headers as Record<string, string>;
    expect(auth.Authorization).toBe("token tok");
  });

  it("does not post again when the same verdict is already on the commit", async () => {
    const s = server([{ context: MERGE_CHECK_CONTEXT, status: "success", description: "Meets V19 rules for Production." }]);
    const client = createForgejoMergeCheckClient(credential, { owner: "acme", name: "api" }, { fetchImpl: s.fetchImpl });
    const outcomes = await runMergeChecks(client, [rule], "https://visionxixlabs.com/x");
    expect(outcomes[0].result).toBe("unchanged");
    expect(s.posts).toEqual([]);
  });

  it("reports a token that can't write statuses", async () => {
    const s = server([], 403);
    const client = createForgejoMergeCheckClient(credential, { owner: "acme", name: "api" }, { fetchImpl: s.fetchImpl });
    await expect(runMergeChecks(client, [rule], "https://visionxixlabs.com/x")).rejects.toThrow("forgejo_status_write_denied");
  });

  it("refuses unsafe repository names", () => {
    expect(() => createForgejoMergeCheckClient(credential, { owner: "../x", name: "api" })).toThrow("forgejo_repository_invalid");
  });
});
