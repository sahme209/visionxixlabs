import "server-only";

import { z } from "zod";
import { readBoundedGithubBody, withGithubAbort } from "@/lib/connectors/github/boundedGithubRead";
import type { ForgejoCredential } from "./forgejoServer";
import {
  decideMergeCheck,
  MERGE_CHECK_CONTEXT,
  type MergeCheckRule,
  type MergeCheckVerdict,
} from "./mergeCheck";

/**
 * Reads open pull requests on the workspace's Forgejo / Gitea server and
 * writes V19's `v19/merge-check` commit status on each head commit.
 *
 * The only write is that one commit status. It needs a token with
 * repository write access; a read-only token gets `forgejo_status_write_denied`
 * and nothing else changes.
 */

const MAX_PULLS = 50;
const READ_LIMIT = 1024 * 1024;
const segment = /^[A-Za-z0-9_][A-Za-z0-9_.-]{0,254}$/;
const sha = /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/;

const pullSchema = z.object({
  number: z.number().int().positive(),
  title: z.string().max(1024),
  body: z.string().max(262_144).nullish(),
  html_url: z.string().url().max(2048),
  user: z.object({ login: z.string().min(1).max(255) }),
  head: z.object({ sha: z.string().regex(sha) }),
  base: z.object({ ref: z.string().min(1).max(255) }),
  labels: z.array(z.object({ name: z.string().max(255) })).nullish(),
}).passthrough();

const reviewSchema = z.object({
  user: z.object({ login: z.string().min(1).max(255) }).nullish(),
  state: z.string().max(40),
  commit_id: z.string().max(64).nullish(),
  dismissed: z.boolean().nullish(),
  stale: z.boolean().nullish(),
}).passthrough();

const combinedSchema = z.object({
  statuses: z.array(z.object({
    context: z.string().max(255),
    status: z.string().max(40),
    description: z.string().max(1024).nullish(),
  }).passthrough()).nullish(),
}).passthrough();

export interface ForgejoOpenPullRequest {
  number: number;
  title: string;
  body: string;
  htmlUrl: string;
  authorLogin: string;
  headSha: string;
  targetBranch: string;
  labels: string[];
}

export interface MergeCheckOutcome {
  number: number;
  headSha: string;
  verdict: MergeCheckVerdict;
  /** posted = new status written; unchanged = same verdict already on the commit. */
  result: "posted" | "unchanged";
}

export interface ForgejoMergeCheckClientOptions {
  fetchImpl?: typeof fetch;
  signal?: AbortSignal;
}

export function createForgejoMergeCheckClient(
  credential: ForgejoCredential,
  repository: { owner: string; name: string },
  opts: ForgejoMergeCheckClientOptions = {},
) {
  if (!segment.test(repository.owner) || !segment.test(repository.name)) throw new Error("forgejo_repository_invalid");
  const fetchImpl = opts.fetchImpl ?? globalThis.fetch;
  const origin = new URL(credential.baseUrl).origin;
  const repoPath = `/api/v1/repos/${encodeURIComponent(repository.owner)}/${encodeURIComponent(repository.name)}`;

  function deadline(): AbortSignal {
    const timer = AbortSignal.timeout(10_000);
    return opts.signal ? AbortSignal.any([opts.signal, timer]) : timer;
  }

  async function read<T>(path: string, query: Record<string, string>, schema: z.ZodType<T>): Promise<T> {
    const signal = deadline();
    const url = new URL(`${repoPath}${path}`, origin);
    url.search = new URLSearchParams(query).toString();
    const response = await withGithubAbort(fetchImpl(url, {
      method: "GET",
      headers: { Accept: "application/json", Authorization: `token ${credential.token}` },
      credentials: "omit",
      cache: "no-store",
      redirect: "error",
      signal,
    }), signal);
    if (response.status === 401 || response.status === 403) {
      void response.body?.cancel().catch(() => {});
      throw new Error("forgejo_auth_failed");
    }
    if (response.status !== 200
      || response.headers.get("content-type")?.split(";")[0]?.toLowerCase() !== "application/json") {
      void response.body?.cancel().catch(() => {});
      throw new Error("forgejo_api_failed");
    }
    const bytes = await readBoundedGithubBody(response, signal, READ_LIMIT);
    return schema.parse(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)));
  }

  return {
    async listOpenPullRequests(): Promise<ForgejoOpenPullRequest[]> {
      const rows = await read("/pulls", { state: "open", limit: String(MAX_PULLS), page: "1", sort: "recentupdate" }, z.array(pullSchema).max(MAX_PULLS));
      return rows
        .filter((row) => new URL(row.html_url).origin === origin)
        .map((row) => ({
          number: row.number,
          title: row.title,
          body: row.body ?? "",
          htmlUrl: row.html_url,
          authorLogin: row.user.login,
          headSha: row.head.sha,
          targetBranch: row.base.ref,
          labels: (row.labels ?? []).map((label) => label.name),
        }));
    },

    async listReviews(number: number) {
      const rows = await read(`/pulls/${number}/reviews`, { limit: "50", page: "1" }, z.array(reviewSchema).max(200));
      return rows.flatMap((row) => row.user ? [{
        reviewerLogin: row.user.login,
        state: row.state,
        commitId: row.commit_id ?? null,
        dismissed: Boolean(row.dismissed || row.stale),
      }] : []);
    },

    async readStatuses(headSha: string) {
      if (!sha.test(headSha)) throw new Error("forgejo_api_failed");
      const combined = await read(`/commits/${headSha}/status`, {}, combinedSchema);
      return (combined.statuses ?? []).map((status) => ({
        context: status.context,
        state: status.status,
        description: status.description ?? "",
      }));
    },

    async postStatus(headSha: string, verdict: MergeCheckVerdict, targetUrl: string): Promise<void> {
      if (!sha.test(headSha)) throw new Error("forgejo_api_failed");
      const signal = deadline();
      const response = await withGithubAbort(fetchImpl(new URL(`${repoPath}/statuses/${headSha}`, origin), {
        method: "POST",
        headers: { Accept: "application/json", "Content-Type": "application/json", Authorization: `token ${credential.token}` },
        body: JSON.stringify({ state: verdict.state, context: MERGE_CHECK_CONTEXT, description: verdict.description, target_url: targetUrl }),
        credentials: "omit",
        cache: "no-store",
        redirect: "error",
        signal,
      }), signal);
      void response.body?.cancel().catch(() => {});
      if (response.status === 401) throw new Error("forgejo_auth_failed");
      if (response.status === 403 || response.status === 404) throw new Error("forgejo_status_write_denied");
      if (response.status !== 201 && response.status !== 200) throw new Error("forgejo_api_failed");
    },
  };
}

export type ForgejoMergeCheckClient = ReturnType<typeof createForgejoMergeCheckClient>;

/**
 * Checks every open pull request (up to 50) and writes the verdict when it
 * differs from what V19 last posted on that commit. Stops at the first error.
 */
export async function runMergeChecks(
  client: Pick<ForgejoMergeCheckClient, "listOpenPullRequests" | "listReviews" | "readStatuses" | "postStatus">,
  rules: readonly MergeCheckRule[],
  targetUrl: string,
): Promise<MergeCheckOutcome[]> {
  const outcomes: MergeCheckOutcome[] = [];
  for (const pull of await client.listOpenPullRequests()) {
    const [reviews, statuses] = await Promise.all([client.listReviews(pull.number), client.readStatuses(pull.headSha)]);
    const verdict = decideMergeCheck({
      targetBranch: pull.targetBranch,
      headSha: pull.headSha,
      authorLogin: pull.authorLogin,
      title: pull.title,
      body: pull.body,
      labels: pull.labels,
      reviews,
      statuses,
      rules,
    });
    const current = statuses.find((status) => status.context === MERGE_CHECK_CONTEXT);
    if (current && current.state === verdict.state && current.description === verdict.description) {
      outcomes.push({ number: pull.number, headSha: pull.headSha, verdict, result: "unchanged" });
      continue;
    }
    await client.postStatus(pull.headSha, verdict, targetUrl);
    outcomes.push({ number: pull.number, headSha: pull.headSha, verdict, result: "posted" });
  }
  return outcomes;
}
