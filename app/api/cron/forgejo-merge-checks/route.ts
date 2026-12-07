/**
 * GET/POST /api/cron/forgejo-merge-checks — every 5 minutes, runs the V19
 * merge check for each workspace with an active Forgejo / Gitea connection,
 * and for GitHub-hosted repositories that have a deploy rule (status
 * v19/merge-check on every open pull request into a covered branch).
 * Also sweeps V19 Runner test jobs (lib/ci/ciJobs.ts).
 * Bearer CRON_SECRET guard; 503 when unset. One workspace failing never stops
 * the others.
 */

import { NextResponse, type NextRequest } from "next/server";
import { loadAppEnv } from "@/lib/config/env";
import { prisma } from "@/lib/db";
import { runForgejoMergeChecksForOrganization } from "@/lib/integrations/forgejo/forgejoMergeCheckRun";
import { runGithubMergeChecksForOrganization } from "@/lib/connectors/github/githubMergeCheckRun";
import { compareFinishedCiJobs, sweepCiJobs } from "@/lib/ci/ciJobs";
import { cronBearerMatches } from "@/lib/cron/cronAuth";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 60;

export async function GET(req: NextRequest) { return handle(req); }
export async function POST(req: NextRequest) { return handle(req); }

async function handle(req: NextRequest): Promise<NextResponse> {
  const env = loadAppEnv();
  if (!env.cronSecret) return NextResponse.json({ ok: false, reason: "cron_not_configured" }, { status: 503 });
  if (!cronBearerMatches(req.headers.get("authorization"), env.cronSecret)) {
    return NextResponse.json({ ok: false, reason: "cron_unauthorized" }, { status: 401 });
  }
  const connections = await prisma.tenantIntegrationConnection.findMany({
    where: { provider: "forgejo", status: "active", revokedAt: null },
    select: { organizationId: true },
    take: 200,
  }).catch(() => [] as Array<{ organizationId: string }>);

  const deadline = AbortSignal.timeout(55_000);
  let workspaces = 0;
  let posted = 0;
  let failed = 0;
  for (const { organizationId } of connections) {
    if (deadline.aborted) break;
    try {
      const summary = await runForgejoMergeChecksForOrganization(organizationId, { signal: deadline });
      workspaces += 1;
      for (const repository of summary.repositories) {
        if (repository.ok) posted += repository.outcomes.filter((outcome) => outcome.result === "posted").length;
        else failed += 1;
      }
    } catch {
      failed += 1;
    }
  }
  const github = await prisma.repository.findMany({
    where: { provider: "github", branchEnvironmentPolicies: { some: { enabled: true } } },
    distinct: ["organizationId"],
    select: { organizationId: true },
    take: 200,
  }).catch(() => [] as Array<{ organizationId: string }>);
  let githubWorkspaces = 0;
  for (const { organizationId } of github) {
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
  // V19 Runner: time out jobs whose runner went silent, cancel ones nobody picked up, and record GitHub's time
  // for the same commits so the Runners page can show the speed difference.
  const ci = await sweepCiJobs().catch(() => ({ timedOut: 0, expired: 0 }));
  const compared = deadline.aborted ? 0 : await compareFinishedCiJobs().catch(() => 0);
  return NextResponse.json({ ok: true, workspaces, githubWorkspaces, posted, failed, ci: { ...ci, compared } });
}
