import { describe, expect, it, vi } from "vitest";
import { collectCodeOwners, createForgejoMergeCheckClient, runMergeChecks } from "../forgejoMergeCheckClient";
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
    if (path.endsWith("/pulls/7/commits")) return json([{ sha: HEAD, author: { login: "dana" }, committer: { login: "dana" }, commit: { author: { email: "dana@acme.test" }, committer: { email: "dana@acme.test" } } }]);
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

const b64 = (text: string) => Buffer.from(text, "utf8").toString("base64");

type CommitRow = { sha: string; author?: { login: string } | null; committer?: { login: string } | null; commit?: { author?: { email: string }; committer?: { email: string } } };

function ownersServer(opts: { codeowners?: { path: string; text: string }; files?: string[]; teams?: Record<string, string[]>; reviewer?: string; reviewers?: string[]; commits?: CommitRow[] | ((page: number) => CommitRow[]); commitsStatus?: number }) {
  const posts: Array<{ path: string; body: { state: string; description: string } }> = [];
  const fetchImpl = vi.fn(async (url: URL | string, init?: RequestInit) => {
    const u = new URL(String(url));
    const path = u.pathname;
    if (init?.method === "POST") { posts.push({ path, body: JSON.parse(String(init.body)) }); return new Response(null, { status: 201 }); }
    if (path.endsWith("/pulls")) return json([{ number: 7, title: "Fix", body: null, html_url: "https://code.example.com/acme/api/pulls/7", user: { login: "dana", email: "dana@acme.test" }, state: "open", head: { sha: HEAD }, base: { ref: "main" }, labels: [] }]);
    if (path.endsWith("/pulls/7")) return json({ number: 7, title: "Fix", body: null, html_url: "https://code.example.com/acme/api/pulls/7", user: { login: "dana", email: "dana@acme.test" }, state: "open", head: { sha: HEAD }, base: { ref: "main" }, labels: [] });
    if (path.endsWith("/pulls/7/reviews")) return json([...(opts.reviewer ? [opts.reviewer] : []), ...(opts.reviewers ?? [])].map((login) => ({ user: { login }, state: "APPROVED", commit_id: HEAD })));
    if (path.endsWith("/pulls/7/commits")) {
      if (opts.commitsStatus) return new Response(null, { status: opts.commitsStatus });
      const page = Number(u.searchParams.get("page"));
      const rows = typeof opts.commits === "function" ? opts.commits(page) : page === 1 ? (opts.commits ?? [{ sha: HEAD, author: { login: "dana" }, committer: { login: "dana" } }]) : [];
      return json(rows);
    }
    if (path === "/api/v1/user") return json({ login: "V19-Bot" });
    if (path.endsWith("/pulls/7/files")) return json(u.searchParams.get("page") === "1" ? (opts.files ?? []).map((filename) => ({ filename })) : []);
    if (path.endsWith(`/commits/${HEAD}/status`)) return json({ statuses: [] });
    if (path.includes("/contents/")) {
      const file = decodeURIComponent(path.split("/contents/")[1]);
      if (opts.codeowners?.path === file && u.searchParams.get("ref") === "main") return json({ type: "file", encoding: "base64", content: b64(opts.codeowners.text) });
      return new Response(null, { status: 404 });
    }
    if (path.endsWith("/teams/search")) {
      const name = u.searchParams.get("q") ?? "";
      const org = path.split("/orgs/")[1].split("/")[0];
      return json({ ok: true, data: opts.teams?.[`${org}/${name}`] ? [{ id: 9, name }] : [] });
    }
    if (path.endsWith("/teams/9/members")) {
      const members = Object.values(opts.teams ?? {})[0] ?? [];
      return json(members.map((login) => ({ login })));
    }
    return new Response(null, { status: 404 });
  });
  return { fetchImpl: fetchImpl as unknown as typeof fetch, posts };
}

describe("code owners on V19 Code", () => {
  const ownersRule = { ...rule, requireCodeOwners: true };

  it("reads .forgejo/CODEOWNERS on the target branch and expands teams", async () => {
    const s = ownersServer({ codeowners: { path: ".forgejo/CODEOWNERS", text: "backend/.* @acme/backend\n" }, files: ["backend/a.ts", "README.md"], teams: { "acme/backend": ["Lee", "kim"] } });
    const client = createForgejoMergeCheckClient(credential, { owner: "acme", name: "api" }, { fetchImpl: s.fetchImpl });
    await expect(collectCodeOwners(client, { number: 7, targetBranch: "main" })).resolves.toEqual({
      fileFound: true, complete: true, files: [{ path: "backend/a.ts", owners: ["lee", "kim"] }, { path: "README.md", owners: [] }],
    });
  });

  it("reads a GitHub-style file moved over unchanged", async () => {
    const s = ownersServer({ codeowners: { path: ".github/CODEOWNERS", text: "*.swift @ios\n" }, files: ["App/A.swift"] });
    const client = createForgejoMergeCheckClient(credential, { owner: "acme", name: "api" }, { fetchImpl: s.fetchImpl });
    expect((await collectCodeOwners(client, { number: 7, targetBranch: "main" })).files).toEqual([{ path: "App/A.swift", owners: ["ios"] }]);
  });

  it("reports a missing file, and an unreadable team as incomplete", async () => {
    const none = ownersServer({ files: ["a.ts"] });
    const c1 = createForgejoMergeCheckClient(credential, { owner: "acme", name: "api" }, { fetchImpl: none.fetchImpl });
    expect(await collectCodeOwners(c1, { number: 7, targetBranch: "main" })).toEqual({ fileFound: false, complete: true, files: [] });
    const ghost = ownersServer({ codeowners: { path: "CODEOWNERS", text: ".* @acme/ghosts\n" }, files: ["a.ts"] });
    const c2 = createForgejoMergeCheckClient(credential, { owner: "acme", name: "api" }, { fetchImpl: ghost.fetchImpl });
    expect((await collectCodeOwners(c2, { number: 7, targetBranch: "main" })).complete).toBe(false);
  });

  it("holds a pull request until a code owner approves", async () => {
    const waiting = ownersServer({ codeowners: { path: "CODEOWNERS", text: "backend/.* @lee\n" }, files: ["backend/a.ts"], reviewer: "sam" });
    const c1 = createForgejoMergeCheckClient(credential, { owner: "acme", name: "api" }, { fetchImpl: waiting.fetchImpl });
    const [held] = await runMergeChecks(c1, [ownersRule], "https://v19.test/x");
    expect(held.verdict).toMatchObject({ state: "pending", filesWaitingForOwners: ["backend/a.ts"] });
    const ready = ownersServer({ codeowners: { path: "CODEOWNERS", text: "backend/.* @lee\n" }, files: ["backend/a.ts"], reviewer: "lee" });
    const c2 = createForgejoMergeCheckClient(credential, { owner: "acme", name: "api" }, { fetchImpl: ready.fetchImpl });
    expect((await runMergeChecks(c2, [ownersRule], "https://v19.test/x"))[0].verdict.state).toBe("success");
  });

  it("counts an approval given in V19 and passes the pull request to the lookup", async () => {
    const s = ownersServer({});
    const client = createForgejoMergeCheckClient(credential, { owner: "acme", name: "api" }, { fetchImpl: s.fetchImpl });
    const lookup = vi.fn(async () => ["Production"]);
    const [outcome] = await runMergeChecks(client, [rule], "https://v19.test/x", { v19ApprovedEnvironments: lookup });
    expect(outcome.verdict).toMatchObject({ state: "success", approvedIn: "v19" });
    expect(lookup).toHaveBeenCalledWith(expect.objectContaining({ number: 7, headSha: HEAD, authorEmail: "dana@acme.test" }));
  });

  it("never counts a review left by V19's own account", async () => {
    const s = ownersServer({ reviewer: "v19-bot" });
    const client = createForgejoMergeCheckClient(credential, { owner: "acme", name: "api" }, { fetchImpl: s.fetchImpl });
    expect((await runMergeChecks(client, [rule], "https://v19.test/x"))[0].verdict.reasons).toEqual(["approval_missing"]);
  });

  it("reads one pull request", async () => {
    const s = ownersServer({});
    const client = createForgejoMergeCheckClient(credential, { owner: "acme", name: "api" }, { fetchImpl: s.fetchImpl });
    await expect(client.getPullRequest(7)).resolves.toMatchObject({ number: 7, open: true, headSha: HEAD, targetBranch: "main" });
    await expect(client.getPullRequest(8)).resolves.toBeNull();
  });
});

describe("separation of duties on V19 Code", () => {
  const pushedByLee: CommitRow[] = [
    { sha: HEAD, author: { login: "dana" }, committer: { login: "dana" }, commit: { author: { email: "dana@acme.test" }, committer: { email: "dana@acme.test" } } },
    { sha: "d".repeat(40), author: { login: "Lee" }, committer: { login: "kim" }, commit: { author: { email: "Lee@Acme.test" }, committer: { email: "kim@acme.test" } } },
  ];

  it("doesn't count an approval from someone who wrote or committed a commit, and names them", async () => {
    for (const reviewer of ["lee", "kim"]) {
      const s = ownersServer({ reviewer, commits: pushedByLee });
      const client = createForgejoMergeCheckClient(credential, { owner: "acme", name: "api" }, { fetchImpl: s.fetchImpl });
      const [outcome] = await runMergeChecks(client, [rule], "https://v19.test/x");
      expect(outcome.verdict).toMatchObject({ state: "pending", reasons: ["approval_from_contributor"], ignoredApprovals: [reviewer] });
    }
  });

  it("passes once someone who touched none of it approves, and still records the ignored approval", async () => {
    const s = ownersServer({ reviewers: ["lee", "sam"], commits: pushedByLee });
    const client = createForgejoMergeCheckClient(credential, { owner: "acme", name: "api" }, { fetchImpl: s.fetchImpl });
    const [outcome] = await runMergeChecks(client, [rule], "https://v19.test/x");
    expect(outcome.verdict).toMatchObject({ state: "success", approvedIn: "server", ignoredApprovals: ["lee"] });
  });

  it("hands every commit email to the V19 approval lookup", async () => {
    const s = ownersServer({ commits: pushedByLee });
    const client = createForgejoMergeCheckClient(credential, { owner: "acme", name: "api" }, { fetchImpl: s.fetchImpl });
    const lookup = vi.fn(async () => ["Production"]);
    await runMergeChecks(client, [rule], "https://v19.test/x", { v19ApprovedEnvironments: lookup });
    expect(lookup).toHaveBeenCalledWith(expect.objectContaining({ contributorEmails: expect.arrayContaining(["dana@acme.test", "lee@acme.test", "kim@acme.test"]) }));
  });

  it("fails closed when the commits can't be read or there are too many", async () => {
    const unreadable = ownersServer({ reviewer: "sam", commitsStatus: 500 });
    const c1 = createForgejoMergeCheckClient(credential, { owner: "acme", name: "api" }, { fetchImpl: unreadable.fetchImpl });
    expect((await runMergeChecks(c1, [rule], "https://v19.test/x"))[0].verdict).toMatchObject({ state: "failure", reasons: ["contributors_unverifiable"] });
    const many = ownersServer({ reviewer: "sam", commits: () => Array.from({ length: 50 }, (_, i) => ({ sha: String(i).padStart(40, "e"), author: { login: "dana" } })) });
    const c2 = createForgejoMergeCheckClient(credential, { owner: "acme", name: "api" }, { fetchImpl: many.fetchImpl });
    expect((await runMergeChecks(c2, [rule], "https://v19.test/x"))[0].verdict.reasons).toEqual(["contributors_unverifiable"]);
  });

  it("stops the run on a bad token instead of guessing", async () => {
    const s = ownersServer({ reviewer: "sam", commitsStatus: 401 });
    const client = createForgejoMergeCheckClient(credential, { owner: "acme", name: "api" }, { fetchImpl: s.fetchImpl });
    await expect(runMergeChecks(client, [rule], "https://v19.test/x")).rejects.toThrow("forgejo_auth_failed");
  });

  it("doesn't read commits for a branch no rule covers", async () => {
    const s = ownersServer({ reviewer: "sam", commitsStatus: 500 });
    const client = createForgejoMergeCheckClient(credential, { owner: "acme", name: "api" }, { fetchImpl: s.fetchImpl });
    const [outcome] = await runMergeChecks(client, [{ ...rule, branchPattern: "release/*" }], "https://v19.test/x");
    expect(outcome.verdict.state).toBe("success");
  });
});
