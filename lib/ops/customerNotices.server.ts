/**
<<<<<<< HEAD
 * Runs the daily customer notices (billing notices, onboarding nudges and activation nudges for
 * workspaces stalled before their first deployment) and records a
 * heartbeat the ops watchdog reads to spot a missed day. Every sender de-duplicates by key,
=======
 * Runs the daily customer notices (billing notices and onboarding nudges) and records a
 * heartbeat the ops watchdog reads to spot a missed day. Both senders de-duplicate by key,
>>>>>>> 08a166208d96fede73d85230e5246a346239b70c
 * so running this twice in one day never sends a notice twice.
 */
import "server-only";
import { runBillingNotices } from "@/lib/billing/billingNotices.server";
import { runOnboardingNudges } from "@/lib/onboarding/onboardingNudges.server";
<<<<<<< HEAD
import { runActivationNudges } from "@/lib/onboarding/activationNudges.server";
=======
>>>>>>> 08a166208d96fede73d85230e5246a346239b70c
import { logAudit } from "@/lib/security/auditLog";

export const CUSTOMER_NOTICES_HEARTBEAT = "customer_notices_ran";

export async function runCustomerNotices(trigger: "cron" | "watchdog") {
<<<<<<< HEAD
  const [billing, onboarding, activation] = await Promise.allSettled([runBillingNotices(), runOnboardingNudges(), runActivationNudges()]);
  const ok = billing.status === "fulfilled" && onboarding.status === "fulfilled" && activation.status === "fulfilled";
  const billingSent = billing.status === "fulfilled" ? billing.value.filter((r) => r.sent).length : null;
  const onboardingSent = onboarding.status === "fulfilled" ? onboarding.value : null;
  const activationSent = activation.status === "fulfilled" ? activation.value : null;
  if (ok) await logAudit({ action: CUSTOMER_NOTICES_HEARTBEAT, actor: "system", metadata: { trigger, billingSent, onboardingSent, activationSent } });
  return { ok, billingSent, onboardingSent, activationSent };
=======
  const [billing, onboarding] = await Promise.allSettled([runBillingNotices(), runOnboardingNudges()]);
  const ok = billing.status === "fulfilled" && onboarding.status === "fulfilled";
  const billingSent = billing.status === "fulfilled" ? billing.value.filter((r) => r.sent).length : null;
  const onboardingSent = onboarding.status === "fulfilled" ? onboarding.value : null;
  if (ok) await logAudit({ action: CUSTOMER_NOTICES_HEARTBEAT, actor: "system", metadata: { trigger, billingSent, onboardingSent } });
  return { ok, billingSent, onboardingSent };
>>>>>>> 08a166208d96fede73d85230e5246a346239b70c
}
