import { NextResponse, type NextRequest } from "next/server";
import { runReferralCreditGrants } from "@/lib/growth/referralCreditRun";
import { cronBearerMatches } from "@/lib/cron/cronAuth";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 300;

/** Daily: grants referral credit whose conditions are met. Refuses without CRON_SECRET. */
export async function GET(req: NextRequest) {
  const expected = process.env.CRON_SECRET;
  if (!expected || !cronBearerMatches(req.headers.get("authorization"), expected)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  return NextResponse.json({ ok: true, ...(await runReferralCreditGrants()) });
}
