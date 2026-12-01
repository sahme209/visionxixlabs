import "server-only";
import { z } from "zod";
import { readBoundedGithubBody as readBoundedBody, withGithubAbort as withReadAbort } from "@/lib/connectors/github/boundedGithubRead";
import type {
  ForgejoActionRunPayload,
  ForgejoPullRequestPayload,
  ForgejoReleasePayload,
} from "./providers/forgejoProjectors";
import type { ForgejoFetcher } from "./repositorySyncResponder";

/**
 * Single-page reader for a self-hosted Forgejo / Gitea repository.
 *
 * Same discipline as the GitLab reader: one bounded page per call, no
 * redirects, refuse anything that looks like a partial list, and keep
 * provider bodies and errors private.
 */

const MAX_BODY_BYTES = 1024 * 1024;
const READ_DEADLINE_MS = 10_000;
const pathSegment = /^[A-Za-z0-9_][A-Za-z0-9_.-]{0,254}$/;

export interface CreateForgejoFetcherOptions {
  /** Normalized HTTPS origin from a validated workspace connection. */
  baseUrl: string;
  /** Token from that connection; the caller has already checked it is current. */
  token: string;
  /** The one repository this fetcher may read. */
  repository: { owner: string; name: string };
  signal?: AbortSignal;
  fetchImpl?: typeof fetch;
}

export function createForgejoFetcher(options: CreateForgejoFetcherOptions): ForgejoFetcher {
  const { baseUrl, token, repository, fetchImpl = globalThis.fetch } = options;
  let origin: string;
  try { origin = new URL(baseUrl).origin; } catch { throw new Error("forgejo_read_configuration_invalid"); }
  if (
    !origin.startsWith("https://") || origin !== baseUrl
    || typeof token !== "string" || !/^[!-~]{1,4096}$/.test(token)
    || !pathSegment.test(repository.owner) || !pathSegment.test(repository.name)
  ) throw new Error("forgejo_read_configuration_invalid");

  const incomplete = new Error("forgejo_read_incomplete");
  const cancel = (response: Response) => { void response.body?.cancel().catch(() => {}); };
  const repoPath = `/api/v1/repos/${encodeURIComponent(repository.owner)}/${encodeURIComponent(repository.name)}`;
  const webUrl = z.string().url().refine((value) => {
    const url = new URL(value);
    return url.origin === origin && !url.username && !url.password;
  });

  async function get(repo: { owner: string; name: string }, endpoint: string, query: URLSearchParams): Promise<{ body: unknown; headers: Headers }> {
    if (repo.owner !== repository.owner || repo.name !== repository.name) {
      throw new Error("forgejo_read_not_authorized");
    }
    const deadline = AbortSignal.timeout(READ_DEADLINE_MS);
    const signal = options.signal ? AbortSignal.any([options.signal, deadline]) : deadline;
    const url = new URL(`${repoPath}/${endpoint}`, origin);
    url.search = query.toString();
    try {
      signal.throwIfAborted();
      const response = await withReadAbort(fetchImpl(url, {
        method: "GET",
        headers: { Accept: "application/json", Authorization: `token ${token}` },
        credentials: "omit",
        cache: "no-store",
        redirect: "error",
        signal,
      }).then((result) => {
        if (signal.aborted) cancel(result);
        return result;
      }), signal);
      if (response.status !== 200 || response.redirected
        || response.headers.get("content-type")?.split(";")[0]?.toLowerCase() !== "application/json") {
        cancel(response);
        throw new Error("forgejo_read_unavailable");
      }
      const bytes = await readBoundedBody(response, signal, MAX_BODY_BYTES);
      return {
        body: JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)),
        headers: response.headers,
      };
    } catch (error) {
      if (error instanceof Error && error.message === "forgejo_read_not_authorized") throw error;
      throw new Error("forgejo_read_unavailable");
    }
  }

  /** Forgejo/Gitea advertise further pages with a Link rel="next" header. */
  function assertComplete(headers: Headers, count: number, limit: number) {
    if (/rel\s*=\s*"?next\b/i.test(headers.get("link") ?? "")) throw incomplete;
    const total = Number(headers.get("x-total-count"));
    if (Number.isFinite(total) && total > count) throw incomplete;
    if (count > limit) throw new Error("forgejo_read_unavailable");
  }

  function limitOf(perPage: number | undefined): number {
    const limit = perPage ?? 50;
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 50) throw new Error("forgejo_read_not_authorized");
    return limit;
  }

  function parseRows<T>(rows: unknown, schema: z.ZodType<T>): T[] {
    if (!Array.isArray(rows)) throw new Error("forgejo_read_unavailable");
    try { return rows.map((row) => schema.parse(row)); } catch { throw new Error("forgejo_read_unavailable"); }
  }

  const prRow = z.object({
    number: z.number().int().positive(),
    title: z.string().min(1),
    body: z.string().nullish(),
    state: z.enum(["open", "closed"]),
    merged: z.boolean().optional(),
    merged_at: timestamp.nullish(),
    merged_by: z.object({ login: z.string().min(1) }).nullish(),
    head: z.object({ ref: z.string().min(1), sha: commitSha }),
    base: z.object({ ref: z.string().min(1) }),
    html_url: webUrl,
    labels: z.array(z.object({ name: z.string() })).nullish(),
  });

  const releaseRow = z.object({
    tag_name: z.string().min(1).max(255).regex(/^[^\s/?#]+(?:\/[^\s/?#]+)*$/),
    created_at: timestamp.optional(),
    published_at: timestamp.nullish(),
    body: z.string().nullish(),
    author: z.object({ login: z.string().min(1) }).nullish(),
    draft: z.boolean().optional(),
  });
  const tagRow = z.object({ commit: z.object({ sha: commitSha }) });

  const runRow = z.object({
    id: z.number().int().positive(),
    path: z.string().min(1).max(512).optional(),
    workflow_id: z.string().min(1).max(512).optional(),
    display_title: z.string().nullish(),
    name: z.string().nullish(),
    head_sha: commitSha,
    head_branch: z.string().nullish(),
    status: z.string().min(1).max(40),
    conclusion: z.string().max(40).nullish(),
    started_at: timestamp.nullish(),
    completed_at: timestamp.nullish(),
    html_url: webUrl,
  });

  return {
    async listPullRequests(repo, { perPage }) {
      const limit = limitOf(perPage);
      const { body, headers } = await get(repo, "pulls",
        new URLSearchParams({ state: "all", sort: "recentupdate", limit: String(limit), page: "1" }));
      const rows = parseRows(body, prRow);
      assertComplete(headers, rows.length, limit);
      return rows.map((r): ForgejoPullRequestPayload => ({
        number: r.number,
        title: r.title,
        body: r.body ?? null,
        state: r.state,
        merged: r.merged ?? false,
        merged_at: r.merged_at ?? null,
        merged_by: r.merged_by ?? null,
        head: r.head,
        base: r.base,
        html_url: r.html_url,
        labels: r.labels ?? [],
        // Approvals and head-commit status need extra round trips; the
        // projector keeps them at their safe defaults (not counted as passing).
      }));
    },

    async listReleases(repo, { perPage }) {
      const limit = limitOf(perPage);
      const { body, headers } = await get(repo, "releases",
        new URLSearchParams({ limit: String(limit), page: "1", draft: "false" }));
      const rows = parseRows(body, releaseRow).filter((r) => !r.draft);
      assertComplete(headers, rows.length, limit);
      const out: ForgejoReleasePayload[] = [];
      for (const r of rows) {
        // Releases only carry target_commitish (often a branch), so resolve
        // the tag to the commit it actually points at.
        const tag = await get(repo, `tags/${encodeURIComponent(r.tag_name)}`, new URLSearchParams());
        let sha: string;
        try { sha = tagRow.parse(tag.body).commit.sha; } catch { throw new Error("forgejo_read_unavailable"); }
        out.push({
          tag_name: r.tag_name,
          commitSha: sha,
          ...(r.created_at !== undefined ? { created_at: r.created_at } : {}),
          published_at: r.published_at ?? null,
          body: r.body ?? null,
          author: r.author ?? null,
        });
      }
      return out;
    },

    async listActionRuns(repo, { perPage }) {
      const limit = limitOf(perPage);
      const { body, headers } = await get(repo, "actions/runs",
        new URLSearchParams({ limit: String(limit), page: "1" }));
      const envelope = z.object({ workflow_runs: z.array(z.unknown()), total_count: z.number().int().nonnegative().optional() })
        .safeParse(body);
      if (!envelope.success) throw new Error("forgejo_read_unavailable");
      const rows = parseRows(envelope.data.workflow_runs, runRow);
      assertComplete(headers, rows.length, limit);
      if (envelope.data.total_count !== undefined && envelope.data.total_count > rows.length) throw incomplete;
      return rows.map((r): ForgejoActionRunPayload => ({
        id: r.id,
        path: r.path ?? r.workflow_id ?? "workflow",
        name: r.display_title ?? r.name ?? null,
        head_sha: r.head_sha,
        head_branch: r.head_branch ?? null,
        status: normalizeForgejoRunStatus(r.status, r.conclusion ?? null),
        started_at: r.started_at ?? null,
        completed_at: r.completed_at ?? null,
        html_url: r.html_url,
      }));
    },
  };
}

const commitSha = z.string().regex(/^(?:[0-9a-fA-F]{40}|[0-9a-fA-F]{64})$/);
const timestamp = z.string().refine((value) => Number.isFinite(Date.parse(value)));

/**
 * Servers report runs either with native states (Forgejo: "success",
 * "waiting", …) or GitHub-style status + conclusion (Gitea 1.23+). Fold both
 * into the native set. Anything unrecognised becomes "unknown", which never
 * counts as finished.
 */
export function normalizeForgejoRunStatus(status: string, conclusion: string | null): ForgejoActionRunPayload["status"] {
  const s = status.toLowerCase();
  const native: ReadonlyArray<ForgejoActionRunPayload["status"]> = [
    "unknown", "waiting", "blocked", "queued", "running", "success", "failure", "cancelled", "skipped",
  ];
  if (s === "completed") {
    switch ((conclusion ?? "").toLowerCase()) {
      case "success": return "success";
      case "failure":
      case "timed_out": return "failure";
      case "cancelled": return "cancelled";
      case "skipped": return "skipped";
      case "action_required": return "blocked";
      default: return "unknown";
    }
  }
  if (s === "in_progress") return "running";
  if (s === "pending" || s === "requested") return "waiting";
  if (s === "canceled") return "cancelled";
  return (native as readonly string[]).includes(s) ? (s as ForgejoActionRunPayload["status"]) : "unknown";
}
