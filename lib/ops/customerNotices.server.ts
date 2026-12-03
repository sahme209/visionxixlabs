/**
 * Runs the daily customer notices (billing notices, onboarding nudges and activation nudges for
 * workspaces stalled before their first deployment) and records a
 * heartbeat the ops watchdog reads to spot a missed day. Every sender de-duplicates by key,
 * so running this twice in one day never sends a notice twice.
 */
import "server-only";
import { runBillingNotices } from "@/lib/billing/billingNotices.server";
import { runOnboardingNudges } from "@/lib/onboarding/onboardingNudges.server";
import { runActivationNudges } from "@/lib/onboarding/activationNudges.server";
import { logAudit } from "@/lib/security/auditLog";

export const CUSTOMER_NOTICES_HEARTBEAT = "customer_notices_ran";

export async function runCustomerNotices(trigger: "cron" | "watchdog") {
  const [billing, onboarding, activation] = await Promise.allSettled([runBillingNotices(), runOnboardingNudges(), runActivationNudges()]);
  const ok = billing.status === "fulfilled" && onboarding.status === "fulfilled" && activation.status === "fulfilled";
  const billingSent = billing.status === "fulfilled" ? billing.value.filter((r) => r.sent).length : null;
  const onboardingSent = onboarding.status === "fulfilled" ? onboarding.value : null;
  const activationSent = activation.status === "fulfilled" ? activation.value : null;
  if (ok) await logAudit({ action: CUSTOMER_NOTICES_HEARTBEAT, actor: "system", metadata: { trigger, billingSent, onboardingSent, activationSent } });
  return { ok, billingSent, onboardingSent, activationSent };
}
