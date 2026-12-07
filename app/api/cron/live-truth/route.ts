/**
 * GET/POST /api/cron/live-truth (every 5 minutes). Reads each due Live truth version address once and records which
 * commit the service says it serves next to the commit V19 deployed (lib/watch/liveTruthStore.ts). Sources are claimed
 * before they are read, so overlapping runs never read one twice. Bearer CRON_SECRET; 503 when the secret is unset.
 */
import { NextResponse, type NextRequest } from "next/server";
import { loadAppEnv } from "@/lib/config/env";
import { runLiveTruth } from "@/lib/watch/liveTruthStore";
import { readVersion } from "@/lib/watch/liveTruthProbe";
import { cronBearerMatches } from "@/lib/cron/cronAuth";
import { withEngineRun } from "@/lib/engine/engineRun.server";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 300;

export const GET = withEngineRun("/api/cron/live-truth", (req: NextRequest) => handle(req));
export const POST = (req: NextRequest) => handle(req);

async function handle(req: NextRequest) {
  const env = loadAppEnv();
  if (!env.cronSecret) return NextResponse.json({ ok: false, reason: "cron_not_configured" }, { status: 503 });
  if (!cronBearerMatches(req.headers.get("authorization"), env.cronSecret)) return NextResponse.json({ ok: false, reason: "cron_unauthorized" }, { status: 401 });
  if (process.env.V19_LIVE_TRUTH === "off") return NextResponse.json({ ok: true, skipped: "live_truth_off" });
  try {
    const result = await runLiveTruth({ read: readVersion });
    return NextResponse.json({ ...result, ok: true, ranAt: new Date().toISOString() });
  } catch {
    return NextResponse.json({ ok: false, reason: "live_truth_unavailable" }, { status: 503 });
  }
}
