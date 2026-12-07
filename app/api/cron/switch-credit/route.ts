import { NextResponse, type NextRequest } from "next/server";
import { runSwitchCreditGrants } from "@/lib/billing/switchCreditRun";
import { cronBearerMatches } from "@/lib/cron/cronAuth";
import { withEngineRun } from "@/lib/engine/engineRun.server";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 300;

/** Monthly (1st): grants last month's $500 switch credits. Refuses without CRON_SECRET. */
async function scheduledGET(req: NextRequest) {
  const expected = process.env.CRON_SECRET;
  if (!expected || !cronBearerMatches(req.headers.get("authorization"), expected)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  return NextResponse.json({ ok: true, ...(await runSwitchCreditGrants()) });
}

export const GET = withEngineRun("/api/cron/switch-credit", scheduledGET);
