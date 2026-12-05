// Synthetic GitHub responses; tests who V19 counts as having worked on a change.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { listChangeWriters } from "../githubWriteClient";

const fetchMock = vi.fn();
vi.stubGlobal("fetch", fetchMock);
const json = (status: number, body: unknown) => ({ ok: status >= 200 && status < 300, status, json: async () => body, text: async () => JSON.stringify(body) }) as unknown as Response;

const HEAD = "a".repeat(40);
const BASE = "b".repeat(40);
const commit = (authorEmail: string, authorLogin: string | null, committerEmail: string, committerLogin: string | null) => ({
  commit: { author: { email: authorEmail, name: "A" }, committer: { email: committerEmail, name: "C" } },
  author: authorLogin ? { login: authorLogin } : null, committer: committerLogin ? { login: committerLogin } : null,
});

function route(map: Record<string, unknown>) {
  fetchMock.mockImplementation(async (...args: unknown[]) => {
    const url = String(args[0]);
    // Longest key first, so "/pulls/7/commits" isn't answered by "/pulls/7".
    const key = Object.keys(map).sort((a, b) => b.length - a.length).find((k) => url.includes(k));
    return key ? json(200, map[key]) : json(404, { message: "Not Found" });
  });
}

describe("listChangeWriters", () => {
  beforeEach(() => fetchMock.mockReset());

  it("lists authors and committers since the last deploy plus the pull request's author, skipping GitHub's web-flow", async () => {
    route({
      [`/commits/${HEAD}/pulls`]: [{ number: 7, merged_at: "2026-12-01T00:00:00Z", merge_commit_sha: HEAD }],
      [`/compare/${BASE}...${HEAD}`]: { total_commits: 2, commits: [commit("dana@acme.com", "dana", "dana@acme.com", "dana"), commit("robin@acme.com", "robin", "noreply@github.com", "web-flow")] },
      "/pulls/7": { user: { login: "sam" } },
    });
    const r = await listChangeWriters({ owner: "acme", repo: "app", head: HEAD, base: BASE, installationToken: "t" });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.data.complete).toBe(true);
    expect(r.data.pullRequestNumber).toBe(7);
    expect(r.data.writers).toEqual([
      { email: "dana@acme.com", login: "dana", name: "A", role: "author" },
      { email: "dana@acme.com", login: "dana", name: "C", role: "committer" },
      { email: "robin@acme.com", login: "robin", name: "A", role: "author" },
      { email: null, login: "sam", name: null, role: "pull_request_author" },
    ]);
  });

  it("reports an incomplete list when the change has more than 250 commits", async () => {
    route({
      [`/commits/${HEAD}/pulls`]: [],
      [`/compare/${BASE}...${HEAD}`]: { total_commits: 400, commits: Array.from({ length: 100 }, () => commit("x@acme.com", null, "x@acme.com", null)) },
    });
    const r = await listChangeWriters({ owner: "acme", repo: "app", head: HEAD, base: BASE, installationToken: "t" });
    expect(r.ok && r.data.complete).toBe(false);
  });

  it("uses the merged pull request's commits and the head commit on a first deploy", async () => {
    route({
      [`/commits/${HEAD}/pulls`]: [{ number: 3, merged_at: "2026-12-01T00:00:00Z", merge_commit_sha: HEAD }],
      "/pulls/3/commits": [commit("lee@acme.com", "lee", "lee@acme.com", "lee")],
      [`/commits/${HEAD}`]: commit("lee@acme.com", "lee", "kim@acme.com", "kim"),
      "/pulls/3": { user: { login: "lee" } },
    });
    const r = await listChangeWriters({ owner: "acme", repo: "app", head: HEAD, base: null, installationToken: "t" });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.data.complete).toBe(true);
    expect(r.data.writers.map((w) => `${w.role}:${w.email ?? w.login}`)).toEqual(["author:lee@acme.com", "committer:lee@acme.com", "author:lee@acme.com", "committer:kim@acme.com", "pull_request_author:lee"]);
  });

  it("fails when GitHub can't be read, so callers fail closed", async () => {
    fetchMock.mockResolvedValue(json(500, { message: "boom" }));
    const r = await listChangeWriters({ owner: "acme", repo: "app", head: HEAD, base: BASE, installationToken: "t" });
    expect(r.ok).toBe(false);
  });
});
