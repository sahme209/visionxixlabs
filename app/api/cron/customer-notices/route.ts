import { NextResponse, type NextRequest } from "next/server";
import { runBillingNotices } from "@/lib/billing/billingNotices.server";
import { runOnboardingNudges } from "@/lib/onboarding/onboardingNudges.server";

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
  const [billing, onboarding] = await Promise.allSettled([runBillingNotices(), runOnboardingNudges()]);
  return NextResponse.json({
    ok: billing.status === "fulfilled" && onboarding.status === "fulfilled",
    billingSent: billing.status === "fulfilled" ? billing.value.filter((r) => r.sent).length : null,
    onboardingSent: onboarding.status === "fulfilled" ? onboarding.value : null,
  });
}
