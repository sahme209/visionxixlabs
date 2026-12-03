import { NextResponse, type NextRequest } from "next/server";
import { runOpsWatchdog } from "@/lib/ops/opsWatchdog.server";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 300;

/**
 * Hourly: finds unattended operations that were missed or cut off (stuck or failed contact
 * requests, a missing status sample, missed daily customer notices) and repairs them.
 * Refuses without CRON_SECRET. Turn off with OPS_WATCHDOG=off.
 */
export async function GET(req: NextRequest) {
  const expected = process.env.CRON_SECRET;
  if (!expected || req.headers.get("authorization") !== `Bearer ${expected}`) return NextResponse.json({ ok: false, error: "unauthorized" }, { status: 401 });
  const run = await runOpsWatchdog();
  return NextResponse.json({ ok: run.repairs.every((r) => r.ok), ...run });
}
