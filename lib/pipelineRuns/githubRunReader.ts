/**
 * Pipeline run map — GitHub Actions read boundary.
 *
 * Reads one workflow run (and the short list of recent runs) through the
 * workspace's own V19 GitHub App installation, with a token scoped to exactly
 * the one repository asked for. Read-only: nothing here dispatches, re-runs or
 * cancels anything. The builds themselves keep running on GitHub's machines.
 */

import "server-only";

import { prisma } from "@/lib/db";
import { resolveTenantScopedToken, parseRepositoryFullName } from "@/lib/connectors/github/resolveTenantScopedToken";
import {
  buildRunGraph, gatewayRequestRunId, toRunListItem,
  type GatewayRequestForRun, type ProviderJob, type ProviderPendingDeployment, type ProviderRun, type RunGraph, type RunListItem,
} from "./runGraph";

export type RunReadError = "invalid_repository" | "repository_not_in_workspace" | "github_not_connected" | "github_token_unavailable" | "run_not_found" | "github_unavailable";

const GITHUB_TIMEOUT_MS = 10_000;

function headers(token: string): HeadersInit {
  return { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28", "User-Agent": "v19-run-map/1.0" };
}

async function getJson<T>(path: string, token: string): Promise<{ ok: true; body: T } | { ok: false; status: number }> {
  try {
    const res = await fetch(`https://api.github.com${path}`, { headers: headers(token), cache: "no-store", signal: AbortSignal.timeout(GITHUB_TIMEOUT_MS) });
    if (!res.ok) return { ok: false, status: res.status };
    return { ok: true, body: await res.json() as T };
  } catch {
    return { ok: false, status: 0 };
  }
}

async function getRaw(path: string, token: string): Promise<string | null> {
  try {
    const res = await fetch(`https://api.github.com${path}`, { headers: { ...headers(token), Accept: "application/vnd.github.raw+json" }, cache: "no-store", signal: AbortSignal.timeout(GITHUB_TIMEOUT_MS) });
    if (!res.ok) return null;
    const text = await res.text();
    return text.length <= 512 * 1024 ? text : null;
  } catch {
    return null;
  }
}

export interface WorkspaceRepository { fullName: string; defaultBranch: string }

/** GitHub repositories this workspace has connected, most recently added first. */
export async function listWorkspaceGithubRepositories(organizationId: string): Promise<WorkspaceRepository[]> {
  try {
    const rows = await prisma.repository.findMany({
      where: { organizationId, provider: "github" },
      orderBy: { createdAt: "desc" },
      take: 100,
      select: { remoteOwner: true, remoteName: true, defaultBranch: true },
    });
    return rows.map((r) => ({ fullName: `${r.remoteOwner}/${r.remoteName}`, defaultBranch: r.defaultBranch }));
  } catch {
    return [];
  }
}

async function scopedToken(organizationId: string, repository: string): Promise<{ ok: true; token: string; path: string } | { ok: false; error: RunReadError }> {
  const parsed = parseRepositoryFullName(repository);
  if (!parsed) return { ok: false, error: "invalid_repository" };
  // A token is only minted for a repository the workspace itself registered.
  const repos = await listWorkspaceGithubRepositories(organizationId);
  if (!repos.some((r) => r.fullName.toLowerCase() === repository.toLowerCase())) return { ok: false, error: "repository_not_in_workspace" };
  const token = await resolveTenantScopedToken(organizationId, parsed);
  if (!token.ok) return { ok: false, error: token.error };
  return { ok: true, token: token.token, path: `${encodeURIComponent(parsed.owner)}/${encodeURIComponent(parsed.repo)}` };
}

export async function listRecentRuns(organizationId: string, repository: string): Promise<{ ok: true; runs: RunListItem[] } | { ok: false; error: RunReadError }> {
  const token = await scopedToken(organizationId, repository);
  if (!token.ok) return token;
  const res = await getJson<{ workflow_runs?: ProviderRun[] }>(`/repos/${token.path}/actions/runs?per_page=20&exclude_pull_requests=true`, token.token);
  if (!res.ok) return { ok: false, error: "github_unavailable" };
  return { ok: true, runs: (res.body.workflow_runs ?? []).map(toRunListItem) };
}

/** V19 gateway requests raised from this run (gate.sh writes "(run <id>)" into the summary). */
async function gatewayRequestsForRun(organizationId: string, repository: string, runId: number): Promise<GatewayRequestForRun[]> {
  try {
    const rows = await prisma.agentGatewayRequest.findMany({
      where: { organizationId, summary: { contains: `(run ${runId})` }, target: { startsWith: `${repository}@`, mode: "insensitive" } },
      orderBy: { createdAt: "desc" },
      take: 20,
      select: { id: true, environment: true, status: true, summary: true, createdAt: true, decidedAt: true, decisionNote: true, firstApproverUserId: true, expiresAt: true },
    });
    const now = Date.now();
    return rows
      .filter((r) => gatewayRequestRunId(r.summary) === runId)
      .map((r) => ({
        id: r.id,
        environment: r.environment,
        status: r.status === "pending" && r.expiresAt.getTime() <= now ? "expired" : r.status,
        summary: r.summary,
        createdAt: r.createdAt.toISOString(),
        decidedAt: r.decidedAt ? r.decidedAt.toISOString() : null,
        decisionNote: r.decisionNote,
        awaitingSecondApprover: Boolean(r.firstApproverUserId) && r.status === "pending",
      }));
  } catch {
    return [];
  }
}

export async function readRunGraph(organizationId: string, repository: string, runId: number, now = new Date()): Promise<{ ok: true; graph: RunGraph } | { ok: false; error: RunReadError }> {
  if (!Number.isSafeInteger(runId) || runId <= 0) return { ok: false, error: "run_not_found" };
  const token = await scopedToken(organizationId, repository);
  if (!token.ok) return token;
  const base = `/repos/${token.path}/actions/runs/${runId}`;
  const run = await getJson<ProviderRun>(base, token.token);
  if (!run.ok) return { ok: false, error: run.status === 404 ? "run_not_found" : "github_unavailable" };

  const [jobs, artifacts, pending, gateway, workflowYaml] = await Promise.all([
    getJson<{ jobs?: ProviderJob[] }>(`${base}/jobs?per_page=100&filter=latest`, token.token),
    getJson<{ total_count?: number }>(`${base}/artifacts?per_page=1`, token.token),
    getJson<ProviderPendingDeployment[]>(`${base}/pending_deployments`, token.token),
    gatewayRequestsForRun(organizationId, repository, runId),
    run.body.path && run.body.head_sha && /^\.github\/workflows\/[A-Za-z0-9._/-]+\.ya?ml$/.test(run.body.path)
      ? getRaw(`/repos/${token.path}/contents/${run.body.path.split("/").map(encodeURIComponent).join("/")}?ref=${encodeURIComponent(run.body.head_sha)}`, token.token)
      : Promise.resolve(null),
  ]);
  if (!jobs.ok) return { ok: false, error: "github_unavailable" };

  return {
    ok: true,
    graph: buildRunGraph({
      repository,
      run: run.body,
      jobs: jobs.body.jobs ?? [],
      workflowYaml,
      pendingDeployments: pending.ok && Array.isArray(pending.body) ? pending.body : [],
      gatewayRequests: gateway,
      artifacts: artifacts.ok && typeof artifacts.body.total_count === "number" ? artifacts.body.total_count : null,
      now,
    }),
  };
}
