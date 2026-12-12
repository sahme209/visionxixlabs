/**
 * GET/POST /api/cron/on-call — every minute: pages the person on call for new deployment
 * incidents, escalates pages nobody acknowledged and closes pages whose incident was closed.
 * First it opens (or resolves) incidents for failed or late V19 Batch runs, so they are paged in the same minute
 * (`V19_BATCH_PAGES=off` stops that; a failure there never stops paging).
 * Bearer CRON_SECRET guard; 503 when unset. `V19_ON_CALL=off` stops paging.
 */
import { NextResponse, type NextRequest } from "next/server";
import { loadAppEnv } from "@/lib/config/env";
import { tickOnCall } from "@/lib/onCall/onCallServer";
import { syncBatchPages } from "@/lib/batch/batchPagesServer";
import { syncHostingPages } from "@/lib/hosting/hostingPagesServer";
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
  const now = new Date();
  const batch = await syncBatchPages(now).catch(() => null);
  const hosting = await syncHostingPages(now).catch(() => null);
  const result = await tickOnCall(now);
  return NextResponse.json({ ok: true, ...result, batch, hosting });
}

export const GET = withEngineRun("/api/cron/on-call", scheduledGET);
