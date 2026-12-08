/**
 * GET/POST /api/cron/v19-flags — every 5 minutes, moves V19 Flags changes forward: starts scheduled changes
 * that are due, applies steps whose approval came in, and takes the next rollout step once its time is up
 * (each step re-checks freezes, change windows and staged rollout). Then V19 Watch judges every flag change that
 * is rolling out or in its watch window, and turns failing ones back off (lib/flags/v19/watchBridge.ts).
 * Bearer CRON_SECRET; 503 when unset.
 */
import { NextResponse, type NextRequest } from "next/server";
import { loadAppEnv } from "@/lib/config/env";
import { tickFlags } from "@/lib/flags/v19/flagStore";
import { watchFlagRollouts } from "@/lib/flags/v19/watchBridge";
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
  const deadline = AbortSignal.timeout(55_000);
  const result = await tickFlags(new Date(), deadline).catch(() => null);
  if (!result) return NextResponse.json({ ok: false, reason: "flags_unavailable" }, { status: 503 });
  // Judge after advancing, so a step that just applied is watched from this run on.
  const watch = await watchFlagRollouts(new Date(), deadline).catch(() => ({ judged: 0, reverted: 0, failed: true }));
  return NextResponse.json({ ok: true, ...result, watch });
}

export const GET = withEngineRun("/api/cron/v19-flags", scheduledGET);
