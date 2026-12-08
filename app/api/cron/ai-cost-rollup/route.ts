/**
 * GET /api/cron/ai-cost-rollup — Phase 581 · daily cron.
 *
 * For every workspace with AI calls in the last 25 hours, REBUILDS the
 * calendar month's (UTC) AI figures in WorkspaceUsageSummary from
 * AiCallLog, summed in the database (idempotent, no row cap). On the
 * 1st and 2nd of a month it also closes out the previous month.
 * Body in lib/billing/aiCostRollup.server.ts.
 *
 * Auth: Bearer CRON_SECRET (lib/cron/cronAuth); 503 when the secret is unset.
 */

import { NextResponse, type NextRequest } from "next/server";
import { loadAiBillingMargin } from "@/lib/billing/aiBillingMargin";
import { runAiCostRollup } from "@/lib/billing/aiCostRollup.server";
import { cronSecretFromEnv, isCronRequestAuthorized } from "@/lib/cron/cronAuth";
import { withEngineRun } from "@/lib/engine/engineRun.server";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 300;

async function scheduledGET(req: NextRequest) {
  // Fail closed: with no CRON_SECRET set, nobody may run this job.
  if (!cronSecretFromEnv()) return NextResponse.json({ error: "cron_not_configured" }, { status: 503 });
  if (!isCronRequestAuthorized(req)) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const startedAt = Date.now();
  const result = await runAiCostRollup();
  return NextResponse.json({
    ok: true,
    period: result.periods[0],
    periods: result.periods,
    margin: loadAiBillingMargin(),
    activeWorkspaces: result.activeWorkspaces,
    durationMs: Date.now() - startedAt,
    result: { rolledUp: result.rolledUp, errored: result.errored, deferred: result.deferred },
    ...(result.migrationPending ? { migrationPending: true } : {}),
    sweptAt: new Date().toISOString(),
  });
}

export const GET = withEngineRun("/api/cron/ai-cost-rollup", scheduledGET);
