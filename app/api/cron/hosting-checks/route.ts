import { NextResponse, type NextRequest } from "next/server";
import { sweepWaitingAutoDeploys } from "@/lib/hosting/hostingCheckGateStore";
import { cronBearerMatches } from "@/lib/cron/cronAuth";
import { withEngineRun } from "@/lib/engine/engineRun.server";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 120;

/**
 * Every 5 minutes: looks again at each V19 Hosting environment whose Git auto-deploy waits for a commit's checks,
 * in case GitHub's "check finished" webhook was missed. Deploys commits whose checks passed, records failures,
 * gives up after 2 hours. Refuses without CRON_SECRET; V19_HOSTING_WAIT_CHECKS=off pauses it.
 */
async function scheduledGET(req: NextRequest) {
  const expected = process.env.CRON_SECRET;
  if (!expected || !cronBearerMatches(req.headers.get("authorization"), expected)) return NextResponse.json({ ok: false, error: "unauthorized" }, { status: 401 });
  if (process.env.V19_HOSTING_WAIT_CHECKS === "off") return NextResponse.json({ ok: true, skipped: "switched_off" });
  try {
    const runs = await sweepWaitingAutoDeploys();
    const counts: Record<string, number> = {};
    for (const r of runs) counts[r.outcome] = (counts[r.outcome] ?? 0) + 1;
    return NextResponse.json({ ok: true, looked: runs.length, ...counts });
  } catch {
    return NextResponse.json({ ok: false, error: "hosting_checks_unavailable" }, { status: 503 });
  }
}

export const GET = withEngineRun("/api/cron/hosting-checks", scheduledGET);
