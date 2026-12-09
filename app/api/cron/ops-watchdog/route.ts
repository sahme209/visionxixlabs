import { NextResponse, type NextRequest } from "next/server";
import { runOpsWatchdog } from "@/lib/ops/opsWatchdog.server";
import { cronBearerMatches } from "@/lib/cron/cronAuth";
import { withEngineRun } from "@/lib/engine/engineRun.server";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 300;

/**
 * Hourly: finds unattended operations that were missed or cut off (stuck or failed contact
 * requests, a missing status sample, missed daily customer notices) and repairs them.
 * Refuses without CRON_SECRET. Turn off with OPS_WATCHDOG=off.
 */
async function scheduledGET(req: NextRequest) {
  const expected = process.env.CRON_SECRET;
  if (!expected || !cronBearerMatches(req.headers.get("authorization"), expected)) return NextResponse.json({ ok: false, error: "unauthorized" }, { status: 401 });
  const run = await runOpsWatchdog();
  return NextResponse.json({ ok: run.repairs.every((r) => r.ok) && !run.unread?.length, ...run });
}

export const GET = withEngineRun("/api/cron/ops-watchdog", scheduledGET);
