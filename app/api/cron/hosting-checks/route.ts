import { NextResponse, type NextRequest } from "next/server";
import { sweepWaitingAutoDeploys } from "@/lib/hosting/hostingCheckGateStore";
import { checkMissedJobs } from "@/lib/hosting/hostingAlertsStore";
import { cronBearerMatches } from "@/lib/cron/cronAuth";
import { withEngineRun } from "@/lib/engine/engineRun.server";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 120;

/**
 * Every 5 minutes: looks again at each V19 Hosting environment whose Git auto-deploy waits for a commit's checks,
 * in case GitHub's "check finished" webhook was missed. Deploys commits whose checks passed, records failures,
 * gives up after 2 hours (V19_HOSTING_WAIT_CHECKS=off pauses it). Then raises or resolves the "A job did not start"
 * alert for apps with scheduled jobs (V19_HOSTING_MISSED_JOBS=off pauses it). Refuses without CRON_SECRET.
 */
async function scheduledGET(req: NextRequest) {
  const expected = process.env.CRON_SECRET;
  if (!expected || !cronBearerMatches(req.headers.get("authorization"), expected)) return NextResponse.json({ ok: false, error: "unauthorized" }, { status: 401 });
  const out: Record<string, unknown> = { ok: true };
  let failed = false;
  if (process.env.V19_HOSTING_WAIT_CHECKS === "off") out.checks = "switched_off";
  else {
    try {
      const runs = await sweepWaitingAutoDeploys();
      const counts: Record<string, number> = {};
      for (const r of runs) counts[r.outcome] = (counts[r.outcome] ?? 0) + 1;
      Object.assign(out, { looked: runs.length, ...counts });
    } catch { failed = true; out.checks = "unavailable"; }
  }
  if (process.env.V19_HOSTING_MISSED_JOBS === "off") out.missedJobs = "switched_off";
  else {
    try { out.missedJobs = await checkMissedJobs(); } catch { failed = true; out.missedJobs = "unavailable"; }
  }
  if (failed) return NextResponse.json({ ...out, ok: false, error: "hosting_checks_unavailable" }, { status: 503 });
  return NextResponse.json(out);
}

export const GET = withEngineRun("/api/cron/hosting-checks", scheduledGET);
