/**
 * GET/POST /api/cron/watch (every 5 minutes). Runs each due V19 Watch HTTP check once, ties the result to the
 * release live at that moment, then judges each touched service and, for a failing new release, tells subscribers
 * or starts the governed rollback (lib/watch). Then it feeds the error budget of every `slo:`-tagged environment from
 * its Watch services (lib/slo/autoSamplesServer), so budgets need no posted samples. Checks are claimed before they run, so overlapping runs never run one
 * twice. Heartbeats whose time ran out turn late and alert (lib/watch/watchHeartbeatStore). Bearer CRON_SECRET; 503 when the secret is unset.
 */
import { NextResponse, type NextRequest } from "next/server";
import { loadAppEnv } from "@/lib/config/env";
import { runWatch } from "@/lib/watch/watchStore";
import { probe } from "@/lib/watch/watchProbe";
import { governedWatchRollback } from "@/lib/watch/watchRollback";
import { cronBearerMatches } from "@/lib/cron/cronAuth";
import { withEngineRun } from "@/lib/engine/engineRun.server";
import { syncAutoSlo } from "@/lib/slo/autoSamplesServer";
import { guardPagesEnabled, syncGuardPages } from "@/lib/guard/guardPagesServer";
import { syncWatchPages, watchPagesEnabled } from "@/lib/watch/watchPagesServer";
import { sweepHeartbeats } from "@/lib/watch/watchHeartbeatStore";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 300;

export const GET = withEngineRun("/api/cron/watch", (req: NextRequest) => handle(req));
export const POST = (req: NextRequest) => handle(req);

async function handle(req: NextRequest) {
  const env = loadAppEnv();
  if (!env.cronSecret) return NextResponse.json({ ok: false, reason: "cron_not_configured" }, { status: 503 });
  if (!cronBearerMatches(req.headers.get("authorization"), env.cronSecret)) return NextResponse.json({ ok: false, reason: "cron_unauthorized" }, { status: 401 });
  if (process.env.V19_WATCH === "off") return NextResponse.json({ ok: true, skipped: "watch_off" });
  try {
    const result = await runWatch({ probe, rollback: governedWatchRollback });
    // Budgets are fed after the checks ran, and a budget failure never turns the check run into an error.
    const budgets = process.env.V19_AUTO_SLO === "off" ? { skipped: true as const } : await syncAutoSlo().catch(() => ({ unavailable: true as const }));
    // Then production signals on guarded environments open (or resolve) the incidents V19 On-call pages for.
    const guardPages = !guardPagesEnabled() ? { skipped: true as const } : await syncGuardPages().catch(() => ({ unavailable: true as const }));
    // Elsewhere, a release Watch acted on pages whoever is on call (guarded production is left to the guard above).
    const watchPages = !watchPagesEnabled() ? { skipped: true as const } : await syncWatchPages().catch(() => ({ unavailable: true as const }));
    const heartbeats = await sweepHeartbeats().catch(() => ({ unavailable: true as const }));
    return NextResponse.json({ ...result, budgets, guardPages, watchPages, heartbeats, ok: true, ranAt: new Date().toISOString() });
  } catch {
    return NextResponse.json({ ok: false, reason: "watch_unavailable" }, { status: 503 });
  }
}
