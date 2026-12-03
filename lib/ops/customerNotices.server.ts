/**
 * Runs the daily customer notices (billing notices and onboarding nudges) and records a
 * heartbeat the ops watchdog reads to spot a missed day. Both senders de-duplicate by key,
 * so running this twice in one day never sends a notice twice.
 */
import "server-only";
import { runBillingNotices } from "@/lib/billing/billingNotices.server";
import { runOnboardingNudges } from "@/lib/onboarding/onboardingNudges.server";
import { logAudit } from "@/lib/security/auditLog";

export const CUSTOMER_NOTICES_HEARTBEAT = "customer_notices_ran";

export async function runCustomerNotices(trigger: "cron" | "watchdog") {
  const [billing, onboarding] = await Promise.allSettled([runBillingNotices(), runOnboardingNudges()]);
  const ok = billing.status === "fulfilled" && onboarding.status === "fulfilled";
  const billingSent = billing.status === "fulfilled" ? billing.value.filter((r) => r.sent).length : null;
  const onboardingSent = onboarding.status === "fulfilled" ? onboarding.value : null;
  if (ok) await logAudit({ action: CUSTOMER_NOTICES_HEARTBEAT, actor: "system", metadata: { trigger, billingSent, onboardingSent } });
  return { ok, billingSent, onboardingSent };
}
