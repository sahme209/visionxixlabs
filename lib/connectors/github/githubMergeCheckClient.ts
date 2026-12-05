import "server-only";

import { z } from "zod";
import { readBoundedGithubBody, withGithubAbort } from "./boundedGithubRead";
import { MERGE_CHECK_CONTEXT, type MergeCheckVerdict } from "@/lib/integrations/forgejo/mergeCheck";
import type { ForgejoOpenPullRequest, PullContributors } from "@/lib/integrations/forgejo/forgejoMergeCheckClient";

/**
 * The V19 merge check for pull requests on GitHub-hosted repositories.
 *
 * Same methods as the V19 Code (Forgejo) client, so `evaluatePull` and `runMergeChecks`
 * decide GitHub pull requests with the one rule engine (lib/integrations/forgejo/mergeCheck.ts).
 * V19 posts its verdict as the commit status `v19/merge-check`; with that status required by
 * the branch's protection, a merge pressed on github.com waits until V19's rules pass.
 *
 * Calls use the workspace's GitHub App installation token. Reads fail closed: anything V19
 * can't read (more than 250 commits, a team it can't list) is reported incomplete, never guessed.
 */

const API = "https://api.github.com";
const READ_LIMIT = 4_000_000;
const PER_PAGE = 100;
const MAX_PULLS = 50;
const MAX_CHANGED_FILES = 300;
const MAX_COMMITS = 250;
const segment = /^[A-Za-z0-9_.-]{1,100}$/;
const sha = /^[a-f0-9]{40}$/;
// GitHub's own committer for merges and edits made in the web interface: not a person.
const GITHUB_WEB_FLOW = "web-flow";

const userSchema = z.object({ login: z.string().min(1).max(255) }).passthrough();
const pullSchema = z.object({
  number: z.number().int().positive(),
  title: z.string().max(1024),
  body: z.string().max(262_144).nullish(),
  html_url: z.string().url(),
  state: z.string().max(20),
  draft: z.boolean().nullish(),
  merged: z.boolean().nullish(),
  user: userSchema.nullish(),
  head: z.object({ sha: z.string().regex(sha), ref: z.string().max(255), repo: z.object({ full_name: z.string().max(255) }).passthrough().nullish() }).passthrough(),
  base: z.object({ ref: z.string().max(255) }).passthrough(),
  labels: z.array(z.object({ name: z.string().max(255) }).passthrough()).max(200).nullish(),
}).passthrough();
const reviewSchema = z.object({ user: userSchema.nullish(), state: z.string().max(40), commit_id: z.string().max(64).nullish() }).passthrough();
const combinedSchema = z.object({ statuses: z.array(z.object({ context: z.string().max(255), state: z.string().max(20), description: z.string().max(1024).nullish() }).passthrough()).max(1000).nullish() }).passthrough();
const checkRunsSchema = z.object({ check_runs: z.array(z.object({ name: z.string().max(255), status: z.string().max(40), conclusion: z.string().max(40).nullish() }).passthrough()).max(1000) }).passthrough();
const fileSchema = z.object({ filename: z.string().max(4096) }).passthrough();
const commitSchema = z.object({
  author: userSchema.nullish(),
  committer: userSchema.nullish(),
  commit: z.object({ author: z.object({ email: z.string().max(320).nullish() }).passthrough().nullish(), committer: z.object({ email: z.string().max(320).nullish() }).passthrough().nullish() }).passthrough().nullish(),
}).passthrough();
const contentsSchema = z.object({ type: z.string().max(40), encoding: z.string().max(40).nullish(), content: z.string().max(1_500_000).nullish() }).passthrough();

/** A GitHub pull request, in the shape the merge check reads, plus what V19's own merge needs. */
export interface GithubPullRequest extends ForgejoOpenPullRequest {
  draft: boolean;
  merged: boolean;
  headRef: string;
  /** owner/name of the head branch's repository; differs from the base for a fork. */
  headRepository: string;
}

/** GitHub check run → the status states the merge check counts. */
export function checkRunState(status: string, conclusion: string | null | undefined): string {
  if (status !== "completed") return "pending";
  if (conclusion === "success" || conclusion === "neutral" || conclusion === "skipped") return "success";
  return "failure";
}

/** GitHub review state → the merge check's (Forgejo-style) review state. */
function reviewState(state: string): string {
  const upper = state.toUpperCase();
  return upper === "CHANGES_REQUESTED" ? "REQUEST_CHANGES" : upper;
}

export interface GithubMergeCheckClientOptions { fetchImpl?: typeof fetch; signal?: AbortSignal }

export function createGithubMergeCheckClient(installationToken: string, repository: { owner: string; name: string }, opts: GithubMergeCheckClientOptions = {}) {
  if (!segment.test(repository.owner) || !segment.test(repository.name)) throw new Error("github_repository_invalid");
  const fetchImpl = opts.fetchImpl ?? globalThis.fetch;
  const repoPath = `/repos/${encodeURIComponent(repository.owner)}/${encodeURIComponent(repository.name)}`;
  const headers = { Accept: "application/vnd.github+json", Authorization: `Bearer ${installationToken}`, "X-GitHub-Api-Version": "2022-11-28" };

  function deadline(): AbortSignal {
    const timer = AbortSignal.timeout(10_000);
    return opts.signal ? AbortSignal.any([opts.signal, timer]) : timer;
  }

  /** `allowMissing` turns a 404 into null. 401 is always a bad token. */
  async function get<T>(path: string, query: Record<string, string>, schema: z.ZodType<T>, allowMissing = false): Promise<T | null> {
    const signal = deadline();
    const url = new URL(`${API}${path}`);
    url.search = new URLSearchParams(query).toString();
    const response = await withGithubAbort(fetchImpl(url, { method: "GET", headers, credentials: "omit", cache: "no-store", redirect: "error", signal }), signal);
    if (response.status === 401) { void response.body?.cancel().catch(() => {}); throw new Error("github_auth_failed"); }
    if (allowMissing && (response.status === 404 || response.status === 403)) { void response.body?.cancel().catch(() => {}); return null; }
    if (response.status !== 200 || response.headers.get("content-type")?.split(";")[0]?.toLowerCase() !== "application/json") {
      void response.body?.cancel().catch(() => {});
      throw new Error("github_api_failed");
    }
    const bytes = await readBoundedGithubBody(response, signal, READ_LIMIT);
    return schema.parse(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)));
  }
  async function read<T>(path: string, query: Record<string, string>, schema: z.ZodType<T>): Promise<T> {
    const result = await get(`${repoPath}${path}`, query, schema);
    if (result === null) throw new Error("github_api_failed");
    return result;
  }

  function toPull(row: z.infer<typeof pullSchema>): GithubPullRequest {
    return {
      number: row.number,
      title: row.title,
      body: row.body ?? "",
      htmlUrl: row.html_url,
      authorLogin: row.user?.login ?? "",
      // GitHub doesn't give the author's email on a pull request; commit emails cover it.
      authorEmail: "",
      open: row.state === "open",
      headSha: row.head.sha,
      targetBranch: row.base.ref,
      labels: (row.labels ?? []).map((label) => label.name),
      draft: Boolean(row.draft),
      merged: Boolean(row.merged),
      headRef: row.head.ref,
      headRepository: row.head.repo?.full_name ?? "",
    };
  }

  return {
    async listOpenPullRequests(): Promise<GithubPullRequest[]> {
      const rows = await read("/pulls", { state: "open", per_page: String(MAX_PULLS), page: "1", sort: "updated", direction: "desc" }, z.array(pullSchema).max(MAX_PULLS));
      return rows.map(toPull);
    },

    /** GitHub App installation tokens can't read /user; V19 never leaves reviews, so there is nothing to filter. */
    async tokenLogin(): Promise<string | null> {
      return null;
    },

    async getPullRequest(number: number): Promise<GithubPullRequest | null> {
      if (!Number.isSafeInteger(number) || number < 1) throw new Error("github_api_failed");
      const row = await get(`${repoPath}/pulls/${number}`, {}, pullSchema, true);
      return row ? toPull(row) : null;
    },

    /** Changed file paths, or null when there are more than V19 checks. */
    async listChangedFiles(number: number): Promise<string[] | null> {
      const files: string[] = [];
      for (let page = 1; page <= 30; page += 1) {
        const rows = await read(`/pulls/${number}/files`, { per_page: String(PER_PAGE), page: String(page) }, z.array(fileSchema).max(PER_PAGE));
        for (const row of rows) if (!files.includes(row.filename)) files.push(row.filename);
        if (files.length > MAX_CHANGED_FILES) return null;
        if (rows.length < PER_PAGE) return files;
      }
      return null;
    },

    /** Who wrote or committed the pull request's commits; incomplete past 250 commits or on a failed read. */
    async listCommitContributors(number: number): Promise<PullContributors> {
      const logins = new Set<string>();
      const emails = new Set<string>();
      let seen = 0;
      for (let page = 1; page <= 3; page += 1) {
        let rows: Array<z.infer<typeof commitSchema>>;
        try {
          rows = await read(`/pulls/${number}/commits`, { per_page: String(PER_PAGE), page: String(page) }, z.array(commitSchema).max(PER_PAGE));
        } catch (error) {
          if (error instanceof Error && error.message === "github_auth_failed") throw error;
          return { complete: false, logins: [...logins], emails: [...emails] };
        }
        for (const row of rows) {
          for (const person of [row.author, row.committer]) {
            const login = person?.login?.toLowerCase();
            if (login && login !== GITHUB_WEB_FLOW) logins.add(login);
          }
          for (const signature of [row.commit?.author, row.commit?.committer]) {
            const email = signature?.email?.trim().toLowerCase();
            if (email && email !== "noreply@github.com") emails.add(email);
          }
        }
        seen += rows.length;
        if (seen > MAX_COMMITS) return { complete: false, logins: [...logins], emails: [...emails] };
        if (rows.length < PER_PAGE) return { complete: true, logins: [...logins], emails: [...emails] };
      }
      return { complete: false, logins: [...logins], emails: [...emails] };
    },

    /** The first CODEOWNERS file on `ref`, in the order GitHub reads them. */
    async readCodeOwners(ref: string): Promise<{ path: string; text: string; dialect: "forgejo" | "github" } | null> {
      for (const path of [".github/CODEOWNERS", "CODEOWNERS", "docs/CODEOWNERS"]) {
        const file = await get(`${repoPath}/contents/${path.split("/").map(encodeURIComponent).join("/")}`, { ref }, contentsSchema, true);
        if (!file || file.type !== "file" || file.encoding !== "base64" || typeof file.content !== "string") continue;
        const text = new TextDecoder("utf-8", { fatal: false }).decode(Uint8Array.from(atob(file.content.replace(/\s+/g, "")), (c) => c.charCodeAt(0)));
        return { path, text, dialect: "github" };
      }
      return null;
    },

    /** Logins in `org/team`, lower case; null when V19 can't read the team (then code owners fail closed). */
    async teamMembers(org: string, team: string): Promise<string[] | null> {
      if (!segment.test(org) || !segment.test(team)) return null;
      const members: string[] = [];
      for (let page = 1; page <= 10; page += 1) {
        const rows = await get(`/orgs/${encodeURIComponent(org)}/teams/${encodeURIComponent(team)}/members`, { per_page: String(PER_PAGE), page: String(page) }, z.array(userSchema).max(PER_PAGE), true);
        if (!rows) return null;
        for (const row of rows) members.push(row.login.toLowerCase());
        if (rows.length < PER_PAGE) return members;
      }
      return null;
    },

    /** Changed files with their diff (GitHub omits the patch for very large files), up to 300. */
    async listFilesWithPatch(number: number): Promise<{ files: Array<{ path: string; status: string; additions: number; deletions: number; patch: string | null; previousPath: string | null }>; complete: boolean }> {
      const files: Array<{ path: string; status: string; additions: number; deletions: number; patch: string | null; previousPath: string | null }> = [];
      const schema = z.array(z.object({ filename: z.string().max(4096), status: z.string().max(20), additions: z.number().int().nonnegative(), deletions: z.number().int().nonnegative(), patch: z.string().max(400_000).nullish(), previous_filename: z.string().max(4096).nullish() }).passthrough()).max(PER_PAGE);
      for (let page = 1; page <= 3; page += 1) {
        const rows = await read(`/pulls/${number}/files`, { per_page: String(PER_PAGE), page: String(page) }, schema);
        for (const row of rows) files.push({ path: row.filename, status: row.status, additions: row.additions, deletions: row.deletions, patch: row.patch ?? null, previousPath: row.previous_filename ?? null });
        if (rows.length < PER_PAGE) return { files, complete: true };
      }
      return { files, complete: false };
    },

    /** The pull request's commits, oldest first (up to 100). */
    async listCommits(number: number): Promise<Array<{ sha: string; message: string; author: string; date: string | null }>> {
      const rows = await read(`/pulls/${number}/commits`, { per_page: String(PER_PAGE), page: "1" }, z.array(z.object({ sha: z.string().regex(sha), author: userSchema.nullish(), commit: z.object({ message: z.string().max(65_536), author: z.object({ name: z.string().max(255).nullish(), date: z.string().max(64).nullish() }).passthrough().nullish() }).passthrough() }).passthrough()).max(PER_PAGE));
      return rows.map((row) => ({ sha: row.sha, message: row.commit.message.split("\n")[0]!.slice(0, 300), author: row.author?.login ?? row.commit.author?.name ?? "", date: row.commit.author?.date ?? null }));
    },

    /** Open pull requests whose head is this commit (for a status or check that names only a commit). */
    async pullNumbersForCommit(commitSha: string): Promise<number[]> {
      if (!sha.test(commitSha)) return [];
      const rows = await read(`/commits/${commitSha}/pulls`, { per_page: "20" }, z.array(z.object({ number: z.number().int().positive(), state: z.string().max(20), head: z.object({ sha: z.string().max(64) }).passthrough() }).passthrough()).max(100));
      return rows.filter((row) => row.state === "open" && row.head.sha === commitSha).map((row) => row.number);
    },

    async listReviews(number: number) {
      const rows = await read(`/pulls/${number}/reviews`, { per_page: String(PER_PAGE), page: "1" }, z.array(reviewSchema).max(PER_PAGE));
      return rows.flatMap((row) => row.user ? [{
        reviewerLogin: row.user.login,
        state: reviewState(row.state),
        commitId: row.commit_id ?? null,
        dismissed: row.state.toUpperCase() === "DISMISSED",
      }] : []);
    },

    /** Commit statuses and check runs on the commit, as one list of named results. */
    async readStatuses(headSha: string) {
      if (!sha.test(headSha)) throw new Error("github_api_failed");
      const [combined, runs] = await Promise.all([
        read(`/commits/${headSha}/status`, { per_page: String(PER_PAGE) }, combinedSchema),
        read(`/commits/${headSha}/check-runs`, { per_page: String(PER_PAGE), filter: "latest" }, checkRunsSchema),
      ]);
      return [
        ...(combined.statuses ?? []).map((status) => ({ context: status.context, state: status.state, description: status.description ?? "" })),
        ...runs.check_runs.map((run) => ({ context: run.name, state: checkRunState(run.status, run.conclusion), description: run.conclusion ?? run.status })),
      ];
    },

    async postStatus(headSha: string, verdict: MergeCheckVerdict, targetUrl: string): Promise<void> {
      if (!sha.test(headSha)) throw new Error("github_api_failed");
      const signal = deadline();
      const response = await withGithubAbort(fetchImpl(new URL(`${API}${repoPath}/statuses/${headSha}`), {
        method: "POST",
        headers: { ...headers, "Content-Type": "application/json" },
        body: JSON.stringify({ state: verdict.state, context: MERGE_CHECK_CONTEXT, description: verdict.description, target_url: targetUrl }),
        credentials: "omit",
        cache: "no-store",
        redirect: "error",
        signal,
      }), signal);
      void response.body?.cancel().catch(() => {});
      if (response.status === 401) throw new Error("github_auth_failed");
      // The GitHub App hasn't been granted "Commit statuses: write" on this installation yet.
      if (response.status === 403 || response.status === 404) throw new Error("github_status_write_denied");
      if (response.status !== 201) throw new Error("github_api_failed");
    },
  };
}

export type GithubMergeCheckClient = ReturnType<typeof createGithubMergeCheckClient>;
