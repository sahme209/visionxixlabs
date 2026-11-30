/**
 * Pipeline run map — shared HTTP handlers. The web cockpit (/api/control/pipeline-runs)
 * and the desktop app (/api/desktop/pipeline-runs) authenticate differently but
 * answer identically once the caller's workspace is known.
 */

import "server-only";

import { NextResponse } from "next/server";
import { listRecentRuns, listWorkspaceGithubRepositories, readRunGraph, type RunReadError } from "./githubRunReader";
import { decidePipelineGate } from "./gateDecision";

const noStore = { "Cache-Control": "private, no-store" };

const READ_STATUS: Record<RunReadError, number> = {
  invalid_repository: 400,
  repository_not_in_workspace: 404,
  github_not_connected: 409,
  github_token_unavailable: 503,
  run_not_found: 404,
  github_unavailable: 503,
};

export function fail(error: string, status: number, extra: Record<string, unknown> = {}) {
  return NextResponse.json({ ok: false, error, ...extra }, { status, headers: noStore });
}

/** GET list: the workspace's GitHub repositories and recent runs for the chosen one. */
export async function handleRunList(organizationId: string, requestedRepository: string | null) {
  const repositories = await listWorkspaceGithubRepositories(organizationId);
  if (!repositories.length) return NextResponse.json({ ok: true, data: { repositories: [], repository: null, runs: [] } }, { headers: noStore });
  const repository = requestedRepository
    ? repositories.find((r) => r.fullName.toLowerCase() === requestedRepository.toLowerCase())?.fullName ?? null
    : repositories[0].fullName;
  if (!repository) return fail("repository_not_in_workspace", 404);
  const runs = await listRecentRuns(organizationId, repository);
  if (!runs.ok) return fail(runs.error, READ_STATUS[runs.error], { repositories: repositories.map((r) => r.fullName), repository });
  return NextResponse.json({ ok: true, data: { repositories: repositories.map((r) => r.fullName), repository, runs: runs.runs } }, { headers: noStore });
}

export async function handleRunGraph(organizationId: string, repository: string | null, runIdParam: string) {
  if (!repository) return fail("invalid_repository", 400);
  if (!/^[1-9]\d{0,19}$/.test(runIdParam)) return fail("run_not_found", 404);
  const result = await readRunGraph(organizationId, repository, Number(runIdParam));
  if (!result.ok) return fail(result.error, READ_STATUS[result.error]);
  return NextResponse.json({ ok: true, data: result.graph }, { headers: noStore });
}

export async function handleGateDecision(input: { organizationId: string; userId: string; userEmail: string | null; runIdParam: string; body: unknown }) {
  if (!/^[1-9]\d{0,19}$/.test(input.runIdParam)) return fail("gate_not_in_run", 404);
  const body = input.body && typeof input.body === "object" ? input.body as Record<string, unknown> : {};
  const result = await decidePipelineGate({
    organizationId: input.organizationId,
    userId: input.userId,
    userEmail: input.userEmail,
    repository: typeof body.repository === "string" ? body.repository : "",
    runId: Number(input.runIdParam),
    gate: body.gate,
    decision: body.decision,
    note: body.note,
  });
  if (!result.ok) return fail(result.error, result.status, result.settingsUrl ? { settingsUrl: result.settingsUrl } : {});
  return NextResponse.json({ ok: true, data: { state: result.state } }, { headers: noStore });
}
