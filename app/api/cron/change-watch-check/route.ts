/**
 * GET/POST /api/cron/change-watch-check (daily). Announces watched cloud accounts whose audit-log feed has
 * gone silent (`change.watch_silent`), once per silence, and GitHub environments that no longer have the V19 App
 * as a deployment protection rule (`governance.protection_rule_missing`), once per removal.
 * Bearer CRON_SECRET; 503 when the secret is unset.
 */
import { NextResponse, type NextRequest } from "next/server";
import { loadAppEnv } from "@/lib/config/env";
import { checkSilentWatches } from "@/lib/changes/watchSilenceCheck";
import { checkProtectionDrift } from "@/lib/governance/protectionDriftCheck";
import { cronBearerMatches } from "@/lib/cron/cronAuth";
import { withEngineRun } from "@/lib/engine/engineRun.server";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

export const GET = withEngineRun("/api/cron/change-watch-check", (req: NextRequest) => handle(req));
export const POST = (req: NextRequest) => handle(req);

async function handle(req: NextRequest) {
  const env = loadAppEnv();
  if (!env.cronSecret) return NextResponse.json({ ok: false, reason: "cron_not_configured" }, { status: 503 });
  if (!cronBearerMatches(req.headers.get("authorization"), env.cronSecret)) return NextResponse.json({ ok: false, reason: "cron_unauthorized" }, { status: 401 });
  try {
    const r = await checkSilentWatches();
    // Independent of the watch check: a failure here is reported, not allowed to hide the other result.
    const protection = await checkProtectionDrift().catch(() => null);
    return NextResponse.json({ ok: true, ...r, protection: protection ?? { error: "protection_check_unavailable" }, ranAt: new Date().toISOString() });
  } catch {
    return NextResponse.json({ ok: false, reason: "change_watch_unavailable" }, { status: 503 });
  }
}
