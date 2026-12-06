/**
 * GET/POST /api/cron/v19-flags — every 5 minutes, moves V19 Flags changes forward: starts scheduled changes
 * that are due, applies steps whose approval came in, and takes the next rollout step once its time is up
 * (each step re-checks freezes, change windows and staged rollout). Bearer CRON_SECRET; 503 when unset.
 */
import { NextResponse, type NextRequest } from "next/server";
import { loadAppEnv } from "@/lib/config/env";
import { tickFlags } from "@/lib/flags/v19/flagStore";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 60;

export async function GET(req: NextRequest) { return handle(req); }
export async function POST(req: NextRequest) { return handle(req); }

async function handle(req: NextRequest): Promise<NextResponse> {
  const env = loadAppEnv();
  if (!env.cronSecret) return NextResponse.json({ ok: false, reason: "cron_not_configured" }, { status: 503 });
  if ((req.headers.get("authorization") ?? "") !== `Bearer ${env.cronSecret}`) return NextResponse.json({ ok: false, reason: "cron_unauthorized" }, { status: 401 });
  const result = await tickFlags(new Date(), AbortSignal.timeout(55_000)).catch(() => null);
  if (!result) return NextResponse.json({ ok: false, reason: "flags_unavailable" }, { status: 503 });
  return NextResponse.json({ ok: true, ...result });
}
