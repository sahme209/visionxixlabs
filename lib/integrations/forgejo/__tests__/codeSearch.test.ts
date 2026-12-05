import { gzipSync } from "node:zlib";
import { beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => ({ prisma: { repository: { findMany: vi.fn(async () => [
  { id: "r1", remoteOwner: "acme", remoteName: "api", remoteUrl: "https://code.example.com/acme/api.git" },
  { id: "r2", remoteOwner: "acme", remoteName: "web", remoteUrl: "https://code.example.com/acme/web.git" },
  { id: "r3", remoteOwner: "acme", remoteName: "huge", remoteUrl: "https://code.example.com/acme/huge.git" },
]) } } }));
vi.mock("../forgejoConnection", () => ({ loadForgejoCredential: vi.fn(async () => ({ baseUrl: "https://code.example.com", token: "tok" })) }));

import { clipLine, matchLine, parseCodeQuery, searchCode, type CodeQuery } from "../codeSearch";
import { readTar, readTarGz } from "../tarArchive";
import { clearSearchCache, searchWorkspaceCode, searchWorkspaceIssues } from "../forgejoSearch";
import { codeSearchPath } from "../codePaths";

/** A minimal ustar writer, with pax headers for long paths like `git archive` makes. */
function tar(entries: Array<{ path: string; body?: string | Uint8Array; type?: string }>): Uint8Array {
  const blocks: Uint8Array[] = [];
  const header = (name: string, size: number, type: string) => {
    const block = new Uint8Array(512);
    const put = (text: string, at: number, length: number) => block.set(new TextEncoder().encode(text).subarray(0, length), at);
    put(name, 0, 100);
    put("0000644\0", 100, 8); put("0000000\0", 108, 8); put("0000000\0", 116, 8);
    put(size.toString(8).padStart(11, "0") + "\0", 124, 12);
    put("00000000000\0", 136, 12);
    put("        ", 148, 8);
    put(type, 156, 1);
    put("ustar\0", 257, 6); put("00", 263, 2);
    let sum = 0; for (const byte of block) sum += byte;
    put(sum.toString(8).padStart(6, "0") + "\0 ", 148, 8);
    return block;
  };
  const pad = (data: Uint8Array) => { const out = new Uint8Array(Math.ceil(data.length / 512) * 512); out.set(data); return out; };
  blocks.push(header("pax_global_header", 0, "g"));
  for (const entry of entries) {
    const data = typeof entry.body === "string" ? new TextEncoder().encode(entry.body) : entry.body ?? new Uint8Array();
    if (entry.path.length > 100) {
      const record = ` path=${entry.path}\n`;
      let length = record.length + 2; length = String(length + record.length).length + record.length;
      const pax = new TextEncoder().encode(`${length}${record}`);
      blocks.push(header("PaxHeader", pax.length, "x"), pad(pax));
    }
    blocks.push(header(entry.path.slice(0, 100), data.length, entry.type ?? "0"));
    if (data.length) blocks.push(pad(data));
  }
  blocks.push(new Uint8Array(1024));
  const out = new Uint8Array(blocks.reduce((n, b) => n + b.length, 0));
  let at = 0; for (const b of blocks) { out.set(b, at); at += b.length; }
  return out;
}

const longPath = `api/${"deep/".repeat(25)}retry.ts`;
const API_FILES = [
  { path: "api/", type: "5" },
  { path: "api/src/payments/retry.ts", body: "export function retryCharge(attempts: number) {\n\tconst backoff = 200; // retry backoff\n  return attempts * backoff;\n}\n" },
  { path: "api/src/payments/charge.ts", body: "// Charge failed: retry later\nexport const RETRY_LIMIT = 5;\n" },
  { path: "api/.gitea/workflows/ci.yml", body: "name: CI\non: push\n# retry flaky steps\n" },
  { path: "api/logo.png", body: new Uint8Array([137, 80, 78, 71, 0, 0, 1]) },
  { path: "api/link", type: "2" },
  { path: longPath, body: "retry here\n" },
];

describe("readTar", () => {
  it("reads text files, strips the top folder, follows pax paths and skips binaries, links and folders", () => {
    const contents = readTarGz(gzipSync(tar(API_FILES)));
    expect(contents.files.map((file) => file.path)).toEqual(["src/payments/retry.ts", "src/payments/charge.ts", ".gitea/workflows/ci.yml", longPath.slice(4)]);
    expect(contents.skipped).toEqual({ binary: 1, large: 0 });
    expect(contents.truncated).toBe(false);
  });
  it("enforces file size, file count and unpacked size limits", () => {
    expect(readTar(tar(API_FILES), { maxFileBytes: 40 }).skipped.large).toBe(2);
    expect(readTar(tar(API_FILES), { maxFiles: 2 })).toMatchObject({ truncated: true });
    expect(readTar(tar(API_FILES), { maxFiles: 2 }).files).toHaveLength(2);
    expect(() => readTarGz(gzipSync(tar(API_FILES)), { maxUnpacked: 1024 })).toThrow("archive_too_large");
    expect(() => readTarGz(new Uint8Array([1, 2, 3]))).toThrow("archive_unreadable");
  });
  it("refuses paths that climb out of the archive", () => {
    expect(readTar(tar([{ path: "api/../../etc/passwd", body: "x" }])).files).toEqual([]);
  });
});

describe("parseCodeQuery", () => {
  const ok = (input: string): CodeQuery => { const parsed = parseCodeQuery(input); if (!parsed.ok) throw new Error(parsed.error); return parsed.query; };
  it("reads words, phrases, regexes and qualifiers", () => {
    expect(ok('Retry "Charge Failed" repo:acme/API path:/src lang:ts ext:.yml')).toMatchObject({ words: ["retry"], phrase: "charge failed", repo: "acme/api", path: "src", extensions: ["ts", "tsx", "mts", "cts", "yml"], caseSensitive: false });
    expect(ok("Retry case:yes").words).toEqual(["Retry"]);
    expect(ok("/retr(y|ies)\\s+\\d/").regex?.source).toBe("retr(y|ies)\\s+\\d");
    expect(ok("ext:yml")).toMatchObject({ words: [], extensions: ["yml"] });
  });
  it("refuses empty, one-letter, broken and slow regex searches", () => {
    expect(parseCodeQuery("   ")).toEqual({ ok: false, error: "empty_query" });
    expect(parseCodeQuery("repo:api")).toEqual({ ok: false, error: "empty_query" });
    expect(parseCodeQuery("a")).toEqual({ ok: false, error: "query_too_short" });
    expect(parseCodeQuery("/(unclosed/")).toEqual({ ok: false, error: "invalid_regex" });
    expect(parseCodeQuery("/(a+)+$/")).toEqual({ ok: false, error: "unsafe_regex" });
    expect(parseCodeQuery("/(\\w*)*x/")).toEqual({ ok: false, error: "unsafe_regex" });
    expect(parseCodeQuery(`/${"a".repeat(130)}/`)).toEqual({ ok: false, error: "unsafe_regex" });
  });
  it("matches lines and clips long ones around the hit", () => {
    expect(matchLine(ok("retry backoff"), "const retry = backoff()")).toEqual([[6, 11], [14, 21]]);
    expect(matchLine(ok("retry backoff"), "const retry = 1")).toBeNull();
    expect(matchLine(ok("env"), "env.A && env.B")).toEqual([[0, 3], [9, 12]]);
    expect(matchLine(ok("/\\d+/"), "a 12 b 345")).toEqual([[2, 4], [7, 10]]);
    const long = `${"x".repeat(500)}NEEDLE${"y".repeat(500)}`;
    const clipped = clipLine(long, [[500, 506]]);
    expect(clipped.text.startsWith("…")).toBe(true);
    expect(clipped.text.slice(clipped.ranges[0][0], clipped.ranges[0][1])).toBe("NEEDLE");
    const tabs = clipLine("\tfoo", [[1, 4]]);
    expect(tabs.text.slice(tabs.ranges[0][0], tabs.ranges[0][1])).toBe("foo");
  });
});

describe("searchCode", () => {
  const repos = [{ owner: "acme", name: "api", ref: "main", files: readTarGz(gzipSync(tar(API_FILES))).files }];
  it("ranks file-name hits first, then by number of matching lines", () => {
    const parsed = parseCodeQuery("retry");
    if (!parsed.ok) throw new Error();
    const found = searchCode(parsed.query, repos);
    expect(found.results.map((r) => [r.path, r.pathHit, r.totalHits])).toEqual([
      ["src/payments/retry.ts", true, 2],
      [longPath.slice(4), true, 1],
      ["src/payments/charge.ts", false, 2],
      [".gitea/workflows/ci.yml", false, 1],
    ]);
    expect(found.results[0].hits[0]).toMatchObject({ line: 1, ranges: [[16, 21]] });
    expect(found.filesSearched).toBe(4);
  });
  it("filters by path and language and caps what it returns", () => {
    const parsed = parseCodeQuery("retry path:payments lang:ts");
    if (!parsed.ok) throw new Error();
    expect(searchCode(parsed.query, repos).results.map((r) => r.path)).toEqual(["src/payments/retry.ts", "src/payments/charge.ts"]);
    const all = parseCodeQuery("retry");
    if (!all.ok) throw new Error();
    const capped = searchCode(all.query, repos, { maxFiles: 1, perFile: 1 });
    expect(capped).toMatchObject({ totalFiles: 4, truncated: true });
    expect(capped.results[0].hits).toHaveLength(1);
  });
});

const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
const sha = (c: string) => c.repeat(40);

function server(counts: Record<string, number>) {
  const webTar = gzipSync(tar([{ path: "web/app/page.tsx", body: "export default function Page() { return retry(); }\n" }]));
  const fetchImpl = vi.fn(async (url: URL | string) => {
    const u = new URL(String(url));
    const path = u.pathname;
    const match = /^\/api\/v1\/repos\/acme\/(\w+)(.*)$/.exec(path);
    if (match) {
      const [, repo, rest] = match;
      if (rest === "") return json({ name: repo, full_name: `acme/${repo}`, html_url: `https://code.example.com/acme/${repo}`, default_branch: "main" });
      if (rest === "/branches") return json([{ name: "main", commit: { id: sha(repo === "api" ? "a" : repo === "web" ? "b" : "c") } }]);
      if (rest.startsWith("/archive/")) {
        counts[repo] = (counts[repo] ?? 0) + 1;
        if (repo === "huge") return new Response("x", { status: 200, headers: { "content-length": String(30 * 1024 * 1024) } });
        return new Response(repo === "api" ? gzipSync(tar(API_FILES)) : webTar, { status: 200, headers: { "content-type": "application/octet-stream" } });
      }
    }
    if (path === "/api/v1/repos/issues/search") {
      return json([
        { number: 4, title: "Retry declined cards", state: "open", html_url: "x", user: { login: "lee" }, labels: [{ name: "bug", color: "e11d21" }], comments: 2, updated_at: "2026-12-04T00:00:00Z", pull_request: null, repository: { owner: "acme", name: "api", full_name: "acme/api" } },
        { number: 7, title: "Retry banner", state: "closed", html_url: "x", user: { login: "kim" }, labels: [], comments: 0, updated_at: "2026-12-05T00:00:00Z", pull_request: null, repository: { owner: "acme", name: "web", full_name: "acme/web" } },
        { number: 9, title: "Add retries", state: "closed", html_url: "x", user: { login: "kim" }, labels: [], updated_at: "2026-12-03T00:00:00Z", pull_request: { merged: true }, repository: { owner: "acme", name: "api", full_name: "acme/api" } },
        { number: 1, title: "Not ours", state: "open", html_url: "x", user: { login: "x" }, labels: [], repository: { owner: "other", name: "x", full_name: "other/x" } },
      ]);
    }
    return new Response(null, { status: 404 });
  });
  return fetchImpl as unknown as typeof fetch;
}

describe("searchWorkspaceCode", () => {
  beforeEach(() => clearSearchCache());
  it("searches every repository's default branch once per commit and names ones too large to read", async () => {
    const counts: Record<string, number> = {};
    const fetchImpl = server(counts);
    const first = await searchWorkspaceCode("org", "retry", fetchImpl);
    if (!first.ok) throw new Error(first.error);
    expect(first.data.results.map((r) => `${r.name}:${r.path}`)).toContain("web:app/page.tsx");
    expect(first.data).toMatchObject({ repositories: 3, tooLarge: ["acme/huge"], unreachable: [] });
    await searchWorkspaceCode("org", "backoff", fetchImpl);
    expect(counts).toEqual({ api: 1, web: 1, huge: 2 });
    const scoped = await searchWorkspaceCode("org", "retry repo:web", fetchImpl);
    expect(scoped.ok && scoped.data.results.map((r) => r.name)).toEqual(["web"]);
    expect(await searchWorkspaceCode("org", "x", fetchImpl)).toEqual({ ok: false, error: "query_too_short" });
  });
});

describe("searchWorkspaceIssues", () => {
  it("keeps only registered repositories and the asked kind, newest first", async () => {
    const issues = await searchWorkspaceIssues("org", "retry", "issue", "all", server({}));
    expect(issues.ok && issues.data.hits.map((h) => `${h.name}#${h.number} ${h.state}`)).toEqual(["web#7 closed", "api#4 open"]);
    expect(issues.ok && issues.data.hits[1].labels).toEqual([{ name: "bug", color: "e11d21" }]);
    const pulls = await searchWorkspaceIssues("org", "retry", "pull", "all", server({}));
    expect(pulls.ok && pulls.data.hits.map((h) => `${h.number} ${h.state}`)).toEqual(["9 merged"]);
    const scoped = await searchWorkspaceIssues("org", "retry repo:api", "issue", "all", server({}));
    expect(scoped.ok && scoped.data.hits.map((h) => h.number)).toEqual([4]);
    expect(await searchWorkspaceIssues("org", " ", "issue", "open", server({}))).toEqual({ ok: false, error: "empty_query" });
  });
  it("builds search links", () => {
    expect(codeSearchPath("retry", "pulls", "closed")).toBe("/control/code/search?q=retry&type=pulls&state=closed");
    expect(codeSearchPath()).toBe("/control/code/search");
  });
});
