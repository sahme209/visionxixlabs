/**
 * GET/POST /api/cron/batch-scheduler-watch (every 5 minutes). Reads each connected batch scheduler whose connection
 * has "Page On-call when a job fails" on, opens an incident for a job whose latest run failed and resolves it when
 * the latest run succeeds. V19 On-call pages from those incidents. Bearer CRON_SECRET; 503 when the secret is unset.
 * `V19_SCHEDULER_WATCH=off` stops it.
 */
import { NextResponse, type NextRequest } from "next/server";
import { loadAppEnv } from "@/lib/config/env";
import { sweepSchedulerWatch } from "@/lib/integrations/batch/schedulerWatchServer";
import { cronBearerMatches } from "@/lib/cron/cronAuth";
import { withEngineRun } from "@/lib/engine/engineRun.server";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 120;

export const GET = withEngineRun("/api/cron/batch-scheduler-watch", (req: NextRequest) => handle(req));
export const POST = (req: NextRequest) => handle(req);

async function handle(req: NextRequest) {
  const env = loadAppEnv();
  if (!env.cronSecret) return NextResponse.json({ ok: false, reason: "cron_not_configured" }, { status: 503 });
  if (!cronBearerMatches(req.headers.get("authorization"), env.cronSecret)) return NextResponse.json({ ok: false, reason: "cron_unauthorized" }, { status: 401 });
  try {
    return NextResponse.json({ ok: true, ...(await sweepSchedulerWatch()), ranAt: new Date().toISOString() });
  } catch {
    return NextResponse.json({ ok: false, reason: "scheduler_watch_unavailable" }, { status: 503 });
  }
}
