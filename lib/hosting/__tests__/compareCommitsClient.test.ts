import { afterEach, describe, expect, it, vi } from "vitest";
import { compareCommits } from "@/lib/connectors/github/githubWriteClient";

const sha = (c: string) => c.repeat(40);

describe("compareCommits", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("reads GitHub's compare and keeps only names, titles and line counts", async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({
      status: "ahead", ahead_by: 2, behind_by: 0,
      commits: [{ sha: sha("b"), commit: { message: "Fix", author: { name: "Dana" } }, author: { login: "dana" } }, { sha: "bad" }],
      files: [{ filename: "a.ts", status: "modified", additions: 3, deletions: 1, patch: "@@ secret code @@" }],
    }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const r = await compareCommits({ owner: "acme", repo: "web", base: sha("a"), head: sha("b"), installationToken: "t", signal: new AbortController().signal });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.data.aheadBy).toBe(2);
    expect(r.data.commits).toEqual([{ sha: sha("b"), message: "Fix", author: "dana" }]);
    expect(r.data.files).toEqual([{ filename: "a.ts", status: "modified", additions: 3, deletions: 1 }]);
    expect(JSON.stringify(r.data)).not.toContain("secret code");
    expect(String((fetchMock.mock.calls[0] as unknown[])[0])).toBe(`https://api.github.com/repos/acme/web/compare/${sha("a")}...${sha("b")}?per_page=100`);
  });

  it("refuses anything but two full commits and a known status", async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ status: "weird" }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    expect((await compareCommits({ owner: "acme", repo: "web", base: "main", head: sha("b"), installationToken: "t", signal: new AbortController().signal })).ok).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
    expect((await compareCommits({ owner: "acme", repo: "web", base: sha("a"), head: sha("b"), installationToken: "t", signal: new AbortController().signal })).ok).toBe(false);
  });
});
