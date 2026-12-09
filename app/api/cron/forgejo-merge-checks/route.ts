/**
 * GET/POST /api/cron/forgejo-merge-checks — every 5 minutes, runs the V19
 * merge check for each workspace with an active Forgejo / Gitea connection,
 * and for GitHub-hosted repositories that have a deploy rule (status
 * v19/merge-check on every open pull request into a covered branch).
 * Also sweeps V19 Runner test jobs (lib/ci/ciJobs.ts).
 * Bearer CRON_SECRET guard; 503 when unset. One workspace failing never stops
 * the others.
 */

import { sweepRunnerDeploys } from "@/lib/runnerDeploy/runnerDeployStore";
import { NextResponse, type NextRequest } from "next/server";
import { loadAppEnv } from "@/lib/config/env";
import { prisma } from "@/lib/db";
import { runForgejoMergeChecksForOrganization } from "@/lib/integrations/forgejo/forgejoMergeCheckRun";
import { runGithubMergeChecksForOrganization } from "@/lib/connectors/github/githubMergeCheckRun";
import { compareFinishedCiJobs, sweepCiJobs } from "@/lib/ci/ciJobs";
import { sweepSandboxRuns } from "@/lib/agentSandbox/sandboxStore";
import { cronBearerMatches } from "@/lib/cron/cronAuth";
import { withEngineRun } from "@/lib/engine/engineRun.server";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 60;

/** Forgejo's share of the tick when GitHub workspaces are waiting too. */
const MERGE_CHECK_FORGEJO_SHARE_MS = 25_000;

function shuffled<T>(items: readonly T[]): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}

async function scheduledGET(req: NextRequest) { return handle(req); }
export async function POST(req: NextRequest) { return handle(req); }

async function handle(req: NextRequest): Promise<NextResponse> {
  const env = loadAppEnv();
  if (!env.cronSecret) return NextResponse.json({ ok: false, reason: "cron_not_configured" }, { status: 503 });
  if (!cronBearerMatches(req.headers.get("authorization"), env.cronSecret)) {
    return NextResponse.json({ ok: false, reason: "cron_unauthorized" }, { status: 401 });
  }
  const deadline = AbortSignal.timeout(55_000);
  // V19 Runner housekeeping first (time out jobs whose runner went silent, cancel ones nobody
  // picked up): it is quick, and a slow merge-check pass must never push it past the tick.
  const ci = await sweepCiJobs().catch(() => ({ timedOut: 0, expired: 0 }));
  await sweepSandboxRuns().catch(() => undefined);
  await sweepRunnerDeploys().catch(() => undefined);

  const connections = await prisma.tenantIntegrationConnection.findMany({
    where: { provider: "forgejo", status: "active", revokedAt: null },
    select: { organizationId: true },
    take: 200,
  }).catch(() => [] as Array<{ organizationId: string }>);
  const github = await prisma.repository.findMany({
    where: { provider: "github", branchEnvironmentPolicies: { some: { enabled: true } } },
    distinct: ["organizationId"],
    select: { organizationId: true },
    take: 200,
  }).catch(() => [] as Array<{ organizationId: string }>);

  // Forgejo gets at most half the time when GitHub workspaces are waiting too, so one slow
  // forge can't starve the other; workspaces go in a fresh random order each tick, so the ones
  // at the end of the list are not the ones that always miss out when time runs short.
  const forgejoDeadline = github.length ? AbortSignal.any([deadline, AbortSignal.timeout(MERGE_CHECK_FORGEJO_SHARE_MS)]) : deadline;
  let workspaces = 0;
  let posted = 0;
  let failed = 0;
  for (const { organizationId } of shuffled(connections)) {
    if (forgejoDeadline.aborted) break;
    try {
      const summary = await runForgejoMergeChecksForOrganization(organizationId, { signal: forgejoDeadline });
      workspaces += 1;
      for (const repository of summary.repositories) {
        if (repository.ok) posted += repository.outcomes.filter((outcome) => outcome.result === "posted").length;
        else failed += 1;
      }
    } catch {
      failed += 1;
    }
  }
  let githubWorkspaces = 0;
  for (const { organizationId } of shuffled(github)) {
    if (deadline.aborted) break;
    try {
      const repositories = await runGithubMergeChecksForOrganization(organizationId, { signal: deadline });
      githubWorkspaces += 1;
      for (const repository of repositories) {
        if (repository.ok) posted += repository.outcomes.filter((outcome) => outcome.result === "posted").length;
        else failed += 1;
      }
      // One line per repository so a status that never appears on GitHub can be traced in the logs (no tokens, no titles).
      console.info("[merge-check] github", JSON.stringify(repositories.map((r) => r.ok ? { repository: r.repository, pulls: r.outcomes.length, posted: r.outcomes.filter((o) => o.result === "posted").length } : { repository: r.repository, error: r.error })));
    } catch {
      failed += 1;
    }
  }
  // Record GitHub's time for the same commits so the Runners page can show the speed difference.
  const compared = deadline.aborted ? 0 : await compareFinishedCiJobs().catch(() => 0);
  return NextResponse.json({ ok: true, workspaces, githubWorkspaces, posted, failed, ci: { ...ci, compared } });
}

export const GET = withEngineRun("/api/cron/forgejo-merge-checks", scheduledGET);
