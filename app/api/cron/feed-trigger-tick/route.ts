/**
 * GET/POST /api/cron/feed-trigger-tick (every 15 minutes). Checks due feed triggers: reads each image
 * feed once and deploys a new CI-built version through the trigger's API key on the governed path.
 * Bearer CRON_SECRET; 503 when the secret is unset.
 */
import { NextResponse, type NextRequest } from "next/server";
import { loadAppEnv } from "@/lib/config/env";
import { runFeedTriggersNow } from "@/lib/releaseops/feedDeployTriggersServer";
import { cronBearerMatches } from "@/lib/cron/cronAuth";
import { withEngineRun } from "@/lib/engine/engineRun.server";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 300;

export const GET = withEngineRun("/api/cron/feed-trigger-tick", (req: NextRequest) => handle(req));
export const POST = (req: NextRequest) => handle(req);

async function handle(req: NextRequest) {
  const env = loadAppEnv();
  if (!env.cronSecret) return NextResponse.json({ ok: false, reason: "cron_not_configured" }, { status: 503 });
  if (!cronBearerMatches(req.headers.get("authorization"), env.cronSecret)) return NextResponse.json({ ok: false, reason: "cron_unauthorized" }, { status: 401 });
  try {
    const r = await runFeedTriggersNow();
    return NextResponse.json({ ok: true, ...r, ranAt: new Date().toISOString() });
  } catch {
    return NextResponse.json({ ok: false, reason: "feed_triggers_unavailable" }, { status: 503 });
  }
}
