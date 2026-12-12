/**
 * Runs the daily customer notices (billing notices, onboarding nudges, activation nudges for
 * workspaces stalled before their first deployment, the AI credit runway email and, on Mondays, the weekly change record) and records a
 * heartbeat the ops watchdog reads to spot a missed day. Every sender de-duplicates by key,
 * so running this twice in one day never sends a notice twice.
 */
import "server-only";
import { runBillingNotices } from "@/lib/billing/billingNotices.server";
import { runOnboardingNudges } from "@/lib/onboarding/onboardingNudges.server";
import { runActivationNudges } from "@/lib/onboarding/activationNudges.server";
import { logAudit } from "@/lib/security/auditLog";
import { runWeeklyChangeRecords } from "@/lib/changes/weeklyChangeRecord.server";
import { runCreditRunwayNotices } from "@/lib/billing/creditRunwayNotice.server";

export const CUSTOMER_NOTICES_HEARTBEAT = "customer_notices_ran";

export async function runCustomerNotices(trigger: "cron" | "watchdog") {
  const [billing, onboarding, activation, record, runway] = await Promise.allSettled([runBillingNotices(), runOnboardingNudges(), runActivationNudges(), runWeeklyChangeRecords(), runCreditRunwayNotices()]);
  const ok = billing.status === "fulfilled" && onboarding.status === "fulfilled" && activation.status === "fulfilled";
  const billingSent = billing.status === "fulfilled" ? billing.value.filter((r) => r.sent).length : null;
  const onboardingSent = onboarding.status === "fulfilled" ? onboarding.value : null;
  const activationSent = activation.status === "fulfilled" ? activation.value : null;
  // The weekly record is best-effort: its failure never marks the daily notices as missed.
  const changeRecordsSent = record.status === "fulfilled" ? record.value : null;
  // Best-effort like the weekly record: a failed credit-runway pass never marks the day as missed.
  const creditRunwaySent = runway.status === "fulfilled" ? runway.value.filter((r) => r.sent).length : null;
  if (ok) await logAudit({ action: CUSTOMER_NOTICES_HEARTBEAT, actor: "system", metadata: { trigger, billingSent, onboardingSent, activationSent, changeRecordsSent, creditRunwaySent } });
  return { ok, billingSent, onboardingSent, activationSent, changeRecordsSent, creditRunwaySent };
}
