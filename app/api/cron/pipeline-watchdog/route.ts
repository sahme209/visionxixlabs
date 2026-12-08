/**
 * GET /api/cron/pipeline-watchdog — every 15 minutes.
 *
 * Workforce pipeline stages run inside the request that advances their run.
 * When that request ends early (function limit, crash, deploy) the stage stays
 * "running" and the run never finishes. This sweep fails such stages after
 * 15 minutes, without re-running them, so their runs end as "failed".
 *
 * It also closes V19 Hosting deploys stuck in flight on a server that went silent
 * (lib/hosting/hostingStore.ts failStalledRollouts), so their deployments end as failed
 * instead of staying "in progress". The two sweeps run independently.
 *
 * Auth: Bearer CRON_SECRET (lib/cron/cronAuth); 503 when the secret is unset.
 */

import { NextResponse, type NextRequest } from "next/server";
import { isCronRequestAuthorized, cronSecretFromEnv } from "@/lib/cron/cronAuth";
import { failAbandonedPipelineStages } from "@/lib/workforce/pipelines/pipelineRunner";
import { failStalledRollouts } from "@/lib/hosting/hostingStore";
import { withEngineRun } from "@/lib/engine/engineRun.server";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 60;

async function scheduledGET(req: NextRequest) { return handle(req); }
export async function POST(req: NextRequest) { return handle(req); }

async function handle(req: NextRequest) {
  if (!cronSecretFromEnv()) return NextResponse.json({ ok: false, error: "cron_not_configured" }, { status: 503 });
  if (!isCronRequestAuthorized(req)) return NextResponse.json({ ok: false, error: "unauthorized" }, { status: 401 });
  const [stages, rollouts] = await Promise.allSettled([failAbandonedPipelineStages(), failStalledRollouts()]);
  const body = {
    ...(stages.status === "fulfilled" ? stages.value : {}),
    stalledRolloutsFailed: rollouts.status === "fulfilled" ? rollouts.value.failed : null,
  };
  if (stages.status === "rejected" || rollouts.status === "rejected") return NextResponse.json({ ok: false, error: "sweep_failed", ...body }, { status: 500 });
  return NextResponse.json({ ok: true, ...body });
}

export const GET = withEngineRun("/api/cron/pipeline-watchdog", scheduledGET);
