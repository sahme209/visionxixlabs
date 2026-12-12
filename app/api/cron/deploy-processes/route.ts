/**
 * GET/POST /api/cron/deploy-processes — every 5 minutes, moves deploy process changes that wait for a production
 * approval forward: saves the new version once every production environment allowed it (gates checked again),
 * closes refused or expired ones, then moves release runs on: a finished part pauses for a person or ends the run. Bearer CRON_SECRET; 503 when unset. V19_DEPLOY_PROCESSES=off pauses it.
 */
import { NextResponse, type NextRequest } from "next/server";
import { loadAppEnv } from "@/lib/config/env";
import { tickProcessChanges } from "@/lib/deployProcess/processStore";
import { tendReleaseRuns } from "@/lib/deployProcess/releaseStore";
import { cronBearerMatches } from "@/lib/cron/cronAuth";
import { withEngineRun } from "@/lib/engine/engineRun.server";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 60;

async function scheduledGET(req: NextRequest) { return handle(req); }
export async function POST(req: NextRequest) { return handle(req); }

async function handle(req: NextRequest): Promise<NextResponse> {
  const env = loadAppEnv();
  if (!env.cronSecret) return NextResponse.json({ ok: false, reason: "cron_not_configured" }, { status: 503 });
  if (!cronBearerMatches(req.headers.get("authorization"), env.cronSecret)) return NextResponse.json({ ok: false, reason: "cron_unauthorized" }, { status: 401 });
  if ((process.env.V19_DEPLOY_PROCESSES ?? "").toLowerCase() === "off") return NextResponse.json({ ok: true, skipped: "deploy_processes_switched_off" });
  const result = await tickProcessChanges(new Date(), AbortSignal.timeout(55_000)).catch(() => null);
  if (!result) return NextResponse.json({ ok: false, reason: "deploy_processes_unavailable" }, { status: 503 });
  // Release runs move on their own; a failure here never hides the changes result.
  const runs = await tendReleaseRuns(new Date()).catch(() => null);
  return NextResponse.json({ ok: true, ...result, releaseRuns: runs ?? "unavailable" });
}

export const GET = withEngineRun("/api/cron/deploy-processes", scheduledGET);
