import { NextResponse, type NextRequest } from "next/server";
import { runReferralCreditGrants } from "@/lib/growth/referralCreditRun";
import { cronBearerMatches } from "@/lib/cron/cronAuth";
import { withEngineRun } from "@/lib/engine/engineRun.server";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 300;

/** Daily: grants referral credit whose conditions are met. Refuses without CRON_SECRET. */
async function scheduledGET(req: NextRequest) {
  const expected = process.env.CRON_SECRET;
  if (!expected || !cronBearerMatches(req.headers.get("authorization"), expected)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  return NextResponse.json({ ok: true, ...(await runReferralCreditGrants()) });
}

export const GET = withEngineRun("/api/cron/referral-credit", scheduledGET);
