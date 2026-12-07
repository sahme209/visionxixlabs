/**
 * GET/POST /api/cron/on-call — every minute: pages the person on call for new deployment
 * incidents, escalates pages nobody acknowledged and closes pages whose incident was closed.
 * Bearer CRON_SECRET guard; 503 when unset. `V19_ON_CALL=off` stops paging.
 */
import { NextResponse, type NextRequest } from "next/server";
import { loadAppEnv } from "@/lib/config/env";
import { tickOnCall } from "@/lib/onCall/onCallServer";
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
  const result = await tickOnCall(new Date());
  return NextResponse.json({ ok: true, ...result });
}

export const GET = withEngineRun("/api/cron/on-call", scheduledGET);
