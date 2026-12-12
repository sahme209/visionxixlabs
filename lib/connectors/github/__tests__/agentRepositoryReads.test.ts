// Synthetic transport only; no real GitHub calls.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { compareRefsForAgent, listOpenPullsForAgent, readCommitHistoryForAgent, readPullForAgent } from "../githubWriteClient";

const fetchMock = vi.fn();
vi.stubGlobal("fetch", fetchMock);
const json = (status: number, body: unknown) => ({ ok: status >= 200 && status < 300, status, json: async () => body, text: async () => JSON.stringify(body) }) as unknown as Response;
function route(map: Record<string, unknown>) {
  fetchMock.mockImplementation(async (url: string) => {
    const key = Object.keys(map).sort((a, b) => b.length - a.length).find(k => url.includes(k));
    return key ? json(200, map[key]) : json(404, { message: "Not Found" });
  });
}
const target = { owner: "a", repo: "b", installationToken: "t" };
const pull = { number: 7, title: "Fix login", user: { login: "dana" }, head: { ref: "v19/fix", sha: "abc" }, base: { ref: "main" }, state: "open", changed_files: 1 };
const urls = () => fetchMock.mock.calls.map(([url]) => String(url));
const onlyReads = () => fetchMock.mock.calls.every(([, init]) => ((init as RequestInit | undefined)?.method ?? "GET") === "GET");

describe("Agent repository reads", () => {
  beforeEach(() => vi.clearAllMocks());

  it("lists open pull requests, newest activity first", async () => {
    route({ "/repos/a/b/pulls?": [pull] });
    const result = await listOpenPullsForAgent(target);
    expect(result).toMatchObject({ ok: true, data: { pullRequests: [{ number: 7, head: "v19/fix" }], more: false } });
    expect(urls()[0]).toContain("state=open&sort=updated&direction=desc");
    expect(onlyReads()).toBe(true);
  });

  it("reads a pull request with its files, reviews and comments", async () => {
    route({
      "/pulls/7": pull,
      "/pulls/7/files": [{ filename: "src/login.ts", status: "modified", additions: 1, deletions: 1, patch: "-a\n+b" }],
      "/pulls/7/reviews": [{ user: { login: "lee" }, state: "APPROVED", body: "", submitted_at: "t" }],
      "/pulls/7/comments": [{ user: { login: "lee" }, path: "src/login.ts", line: 3, body: "Rename this?", created_at: "t" }],
      "/issues/7/comments": [{ user: { login: "bot" }, body: "Preview ready", created_at: "t" }],
    });
    const result = await readPullForAgent({ ...target, number: 7 });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data.files[0]).toMatchObject({ path: "src/login.ts", patch: "-a\n+b" });
    expect(result.data.reviews).toEqual([{ by: "lee", state: "approved", body: null, at: "t" }]);
    expect(result.data.reviewComments[0]).toMatchObject({ path: "src/login.ts", line: 3, body: "Rename this?" });
    expect(result.data.comments[0]).toMatchObject({ by: "bot", body: "Preview ready" });
    expect(result.data.unread).toEqual([]);
    expect(onlyReads()).toBe(true);
  });

  it("names a part GitHub would not return instead of showing it as empty", async () => {
    route({ "/pulls/7": pull, "/pulls/7/files": [], "/pulls/7/reviews": [], "/issues/7/comments": [] });
    const result = await readPullForAgent({ ...target, number: 7 });
    expect(result.ok && result.data.unread).toEqual(["reviewComments"]);
  });

  it("fails when the pull request itself cannot be read", async () => {
    route({});
    expect((await readPullForAgent({ ...target, number: 9 })).ok).toBe(false);
  });

  it("reads history for a ref and path, and compares two refs", async () => {
    route({
      "/commits?": [{ sha: "d".repeat(40), commit: { message: "Fix login", author: { name: "Dana", date: "t" } } }],
      "/compare/": { status: "ahead", ahead_by: 1, behind_by: 0, total_commits: 1, commits: [{ sha: "e".repeat(40), commit: { message: "Add test" } }], files: [] },
    });
    const history = await readCommitHistoryForAgent({ ...target, ref: "v19/fix", path: "src/a b.ts" });
    expect(history).toMatchObject({ ok: true, data: { commits: [{ message: "Fix login" }], more: false } });
    expect(urls()[0]).toContain("sha=v19%2Ffix&path=src%2Fa%20b.ts");
    const compare = await compareRefsForAgent({ ...target, base: "main", head: "v19/fix" });
    expect(compare).toMatchObject({ ok: true, data: { aheadBy: 1, commits: [{ message: "Add test" }] } });
    expect(urls()[1]).toContain("/compare/main...v19%2Ffix");
    expect(onlyReads()).toBe(true);
  });
});
