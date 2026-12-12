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
  try {
    const sample = await takeStatusSample();
    // A sample that could not be saved, or an incident autopilot that failed, is a failed
    // run, so the Engine page shows it; the other parts still ran.
    const ok = sample.recorded && !sample.failedSteps.includes("autopilot");
    return NextResponse.json({ ok, ...sample }, { status: ok ? 200 : 500 });
  } catch {
    return NextResponse.json({ ok: false, error: "status_unavailable" }, { status: 500 });
  }
}

export const GET = withEngineRun("/api/cron/status-sample", scheduledGET);
