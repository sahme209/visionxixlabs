import { NextResponse, type NextRequest } from "next/server";
import { takeStatusSample } from "@/lib/status/statusSample.server";
import { cronBearerMatches } from "@/lib/cron/cronAuth";
import { withEngineRun } from "@/lib/engine/engineRun.server";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 60;

/**
 * Hourly: records the public status so /status can show 90 days of history, then lets the
 * incident autopilot open, update or resolve automatic incidents. Refuses without CRON_SECRET.
 */
async function scheduledGET(req: NextRequest) {
  const expected = process.env.CRON_SECRET;
  if (!expected || !cronBearerMatches(req.headers.get("authorization"), expected)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const sample = await takeStatusSample();
  return NextResponse.json({ ok: true, ...sample });
}

export const GET = withEngineRun("/api/cron/status-sample", scheduledGET);
