import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { cleanRef, cleanRepoPath, createForgejoCodeClient, looksBinary } from "../forgejoCodeClient";

const HEAD = "a".repeat(40);
const credential = { baseUrl: "https://code.example.com", token: "tok" };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const b64 = (text: string) => Buffer.from(text).toString("base64");
const pull = { number: 3, title: "Add login", body: "Fixes CHG12345", state: "open", draft: false, merged: false, mergeable: true, html_url: "https://code.example.com/acme/api/pulls/3", user: { login: "dana", email: "dana@acme.test" }, head: { ref: "feature", sha: HEAD }, base: { ref: "main" }, labels: [{ name: "auth", color: "ff0000" }], additions: 12, deletions: 3, changed_files: 2, comments: 1 };

function server(routes: Record<string, () => Response>) {
  const writes: Array<{ path: string; method: string; body: unknown }> = [];
  const fetchImpl = vi.fn(async (url: URL | string, init?: RequestInit) => {
    const u = new URL(String(url));
    if (init?.method && init.method !== "GET") {
      writes.push({ path: u.pathname, method: init.method, body: JSON.parse(String(init.body)) });
      const route = routes[`${init.method} ${u.pathname}`];
      return route ? route() : json({ id: 99 }, 201);
    }
    const route = routes[`${u.pathname}${u.search}`] ?? routes[u.pathname];
    return route ? route() : new Response(null, { status: 404 });
  });
  return { fetchImpl: fetchImpl as unknown as typeof fetch, writes, calls: fetchImpl };
}

describe("createForgejoCodeClient", () => {
  it("reads the repository, refusing one served from another server", async () => {
    const s = server({ "/api/v1/repos/acme/api": () => json({ name: "api", full_name: "acme/api", html_url: "https://code.example.com/acme/api", default_branch: "trunk", open_pr_counter: 4, mirror: true }) });
    const client = createForgejoCodeClient(credential, { owner: "acme", name: "api" }, { fetchImpl: s.fetchImpl });
    expect(await client.getRepository()).toMatchObject({ fullName: "acme/api", defaultBranch: "trunk", openPullRequests: 4, mirror: true });
    const evil = server({ "/api/v1/repos/acme/api": () => json({ name: "api", full_name: "acme/api", html_url: "https://evil.example.com/acme/api" }) });
    expect(await createForgejoCodeClient(credential, { owner: "acme", name: "api" }, { fetchImpl: evil.fetchImpl }).getRepository()).toBeNull();
  });

  it("lists folders first and reads text and binary files", async () => {
    const s = server({
      "/api/v1/repos/acme/api/contents?ref=main": () => json([{ name: "b.ts", path: "b.ts", type: "file", size: 10 }, { name: "src", path: "src", type: "dir" }, { name: "A.md", path: "A.md", type: "file", size: 3 }]),
      "/api/v1/repos/acme/api/contents/src/app.ts?ref=main": () => json({ name: "app.ts", path: "src/app.ts", type: "file", size: 12, encoding: "base64", content: b64("export {};\n") }),
      "/api/v1/repos/acme/api/contents/logo.png?ref=main": () => json({ name: "logo.png", path: "logo.png", type: "file", size: 4, encoding: "base64", content: Buffer.from([137, 80, 0, 71]).toString("base64") }),
    });
    const client = createForgejoCodeClient(credential, { owner: "acme", name: "api" }, { fetchImpl: s.fetchImpl });
    expect((await client.listTree("main", ""))?.map((entry) => entry.name)).toEqual(["src", "A.md", "b.ts"]);
    expect(await client.readFile("main", "src/app.ts")).toEqual({ kind: "text", path: "src/app.ts", size: 12, text: "export {};\n" });
    expect(await client.readFile("main", "logo.png")).toEqual({ kind: "binary", path: "logo.png", size: 4 });
    expect(await client.readFile("main", "missing.ts")).toBeNull();
  });

  it("refuses unsafe paths and refs without calling the server", async () => {
    const s = server({});
    const client = createForgejoCodeClient(credential, { owner: "acme", name: "api" }, { fetchImpl: s.fetchImpl });
    expect(await client.listTree("main", "../etc")).toBeNull();
    expect(await client.readFile("--upload-pack", "a.ts")).toBeNull();
    expect(s.calls).not.toHaveBeenCalled();
    expect(cleanRepoPath("/src//x")).toBeNull();
    expect(cleanRepoPath("/src/x/")).toBe("src/x");
    expect(cleanRef("feature/login")).toBe("feature/login");
    expect(cleanRef("a..b")).toBeNull();
    expect(looksBinary(new TextEncoder().encode("hello"))).toBe(false);
  });

  it("reads pull requests with state, size and author", async () => {
    const s = server({ "/api/v1/repos/acme/api/pulls/3": () => json(pull) });
    const client = createForgejoCodeClient(credential, { owner: "acme", name: "api" }, { fetchImpl: s.fetchImpl });
    expect(await client.getPull(3)).toMatchObject({ number: 3, state: "open", headRef: "feature", headSha: HEAD, baseRef: "main", authorEmail: "dana@acme.test", additions: 12, labels: [{ name: "auth", color: "ff0000" }] });
    expect(await client.getPull(4)).toBeNull();
  });

  it("returns null for a diff larger than the limit", async () => {
    const s = server({ "/api/v1/repos/acme/api/pulls/3.diff": () => new Response("x".repeat(4 * 1024 * 1024), { status: 200, headers: { "content-type": "text/plain" } }) });
    const client = createForgejoCodeClient(credential, { owner: "acme", name: "api" }, { fetchImpl: s.fetchImpl });
    expect(await client.getPullDiff(3)).toBeNull();
  });

  it("merges only the exact head commit and maps a refusal to a conflict", async () => {
    const ok = server({ [`POST /api/v1/repos/acme/api/pulls/3/merge`]: () => new Response(null, { status: 200 }) });
    await createForgejoCodeClient(credential, { owner: "acme", name: "api" }, { fetchImpl: ok.fetchImpl }).mergePull(3, { style: "squash", headSha: HEAD, title: "Add login (#3)" });
    expect(ok.writes).toEqual([{ path: "/api/v1/repos/acme/api/pulls/3/merge", method: "POST", body: { Do: "squash", head_commit_id: HEAD, MergeTitleField: "Add login (#3)", delete_branch_after_merge: false } }]);
    const refused = server({ [`POST /api/v1/repos/acme/api/pulls/3/merge`]: () => new Response("{}", { status: 409 }) });
    await expect(createForgejoCodeClient(credential, { owner: "acme", name: "api" }, { fetchImpl: refused.fetchImpl }).mergePull(3, { style: "merge", headSha: HEAD })).rejects.toThrow("forgejo_conflict");
    const denied = server({ [`POST /api/v1/repos/acme/api/issues/3/comments`]: () => new Response("{}", { status: 403 }) });
    await expect(createForgejoCodeClient(credential, { owner: "acme", name: "api" }, { fetchImpl: denied.fetchImpl }).addComment(3, "hi")).rejects.toThrow("forgejo_write_denied");
  });

  it("never sends the token anywhere but the connected server", async () => {
    const s = server({ "/api/v1/repos/acme/api/branches?limit=100&page=1": () => json([{ name: "main", protected: true, commit: { id: HEAD, message: "init\nmore" } }]) });
    const client = createForgejoCodeClient(credential, { owner: "acme", name: "api" }, { fetchImpl: s.fetchImpl });
    expect(await client.listBranches()).toEqual([{ name: "main", protected: true, sha: HEAD, message: "init", updatedAt: null }]);
    const [url, init] = s.calls.mock.calls[0] as [URL, RequestInit];
    expect(new URL(String(url)).origin).toBe("https://code.example.com");
    expect(init.redirect).toBe("error");
    expect((init.headers as Record<string, string>).Authorization).toBe("token tok");
  });
});
