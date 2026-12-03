import { NextResponse, type NextRequest } from "next/server";
import { runCustomerNotices } from "@/lib/ops/customerNotices.server";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 120;

/**
 * Daily: emails trial-ending, failed-payment and scheduled-cancellation notices, and one
 * onboarding nudge to new sign-ups with no workspace. Refuses without CRON_SECRET.
 */
export async function GET(req: NextRequest) {
  const expected = process.env.CRON_SECRET;
  if (!expected || req.headers.get("authorization") !== `Bearer ${expected}`) return NextResponse.json({ ok: false, error: "unauthorized" }, { status: 401 });
  return NextResponse.json(await runCustomerNotices("cron"));
}
