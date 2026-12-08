/**
 * GET/POST /api/cron/v19-batch (every 5 minutes). V19 Batch housekeeping: schedule times of flows whose server
 * isn't polling become runs, tasks whose server went silent count as failed attempts (and retry), and runs past
 * their SLA alert once. Bearer CRON_SECRET; 503 when the secret is unset.
 */
import { NextResponse, type NextRequest } from "next/server";
import { loadAppEnv } from "@/lib/config/env";
import { sweepBatch } from "@/lib/batch/batchStore";
import { cronBearerMatches } from "@/lib/cron/cronAuth";
import { withEngineRun } from "@/lib/engine/engineRun.server";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 120;

export const GET = withEngineRun("/api/cron/v19-batch", (req: NextRequest) => handle(req));
export const POST = (req: NextRequest) => handle(req);

async function handle(req: NextRequest) {
  const env = loadAppEnv();
  if (!env.cronSecret) return NextResponse.json({ ok: false, reason: "cron_not_configured" }, { status: 503 });
  if (!cronBearerMatches(req.headers.get("authorization"), env.cronSecret)) return NextResponse.json({ ok: false, reason: "cron_unauthorized" }, { status: 401 });
  try {
    return NextResponse.json({ ok: true, ...(await sweepBatch()), ranAt: new Date().toISOString() });
  } catch {
    return NextResponse.json({ ok: false, reason: "batch_unavailable" }, { status: 503 });
  }
}
