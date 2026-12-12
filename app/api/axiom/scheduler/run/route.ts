/**
 * POST /api/axiom/scheduler/run
 *
 * Cron endpoint — processes all due AxiomScheduledRun records.
 * Called by Vercel Cron (daily) or manually with CRON_SECRET.
 *
 * Auth: Authorization: Bearer $CRON_SECRET
 *
 * Safety: scheduled runs NEVER auto-apply. All actionable items
 * are left in approval_required state for human review.
 */

import { NextRequest, NextResponse } from "next/server";
import { processScheduledRuns } from "@/lib/axiom/scheduler";
import { cronBearerMatches } from "@/lib/cron/cronAuth";
import { withEngineRun } from "@/lib/engine/engineRun.server";

export const maxDuration = 300;

export async function POST(req: NextRequest) {
  if (!isAuthorized(req)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const result = await processScheduledRuns();

    return NextResponse.json({
      ok: true,
      processed: result.processed,
      succeeded: result.succeeded,
      failed: result.failed,
      skipped: result.skipped,
      deferred: result.deferred,
      notificationsSent: result.notifications.length,
    });
  } catch (e) {
    console.error("[axiom scheduler/run]", e);
    return NextResponse.json({ error: "Scheduler run failed" }, { status: 500 });
  }
}

function isAuthorized(req: NextRequest): boolean {
  const authHeader = req.headers.get("authorization");
  const cronSecret = process.env.CRON_SECRET;
  if (cronSecret && cronBearerMatches(authHeader, cronSecret)) return true;
  return false;
}

// Vercel Cron calls GET; this route used to answer only POST, so the daily schedule never ran it.
// Same handler and the same bearer check; scheduled runs still never auto-apply.
export const GET = withEngineRun("/api/axiom/scheduler/run", POST);
