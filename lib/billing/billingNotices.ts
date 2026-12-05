/**
 * Automatic billing notices. Pure; no I/O.
 *
 * Decides which customer emails the daily billing-notices cron sends, so nobody has to watch
 * trials, failed payments or scheduled cancellations by hand:
 *   - trial_ending: a trial that ends within 3 days (once per trial end date).
 *   - payment_failed: a past-due plan (up to 3 reminders, at least 3 days apart, per period).
 *   - cancellation_scheduled: a plan set to cancel at period end (once per period end).
 *   - payment_recovered: a plan that is active again within 35 days of a payment_failed notice
 *     (once per failed period), so the last word a customer hears about it isn't "your payment failed".
 * Each send is recorded as an AuditLog row, action `billing_notice_sent`, metadata
 * { organizationId, kind, key }, which is also how a later run knows it was already sent.
 * The wording states facts and the next step; it never threatens, pressures or promises.
 */

export type BillingNoticeKind = "trial_ending" | "payment_failed" | "cancellation_scheduled" | "payment_recovered";
export const BILLING_NOTICE_KINDS: readonly BillingNoticeKind[] = ["trial_ending", "payment_failed", "cancellation_scheduled", "payment_recovered"];
export const BILLING_NOTICE_ACTION = "billing_notice_sent";

export interface BillingPlanRow {
  organizationId: string;
  tier: string;
  status: string;
  trialEndsAt: Date | null;
  currentPeriodEndsAt: Date | null;
  cancelAtPeriodEnd: boolean;
}

export interface SentNotice { organizationId: string; kind: BillingNoticeKind; key: string; sentAt: Date }

export interface PlannedNotice { organizationId: string; kind: BillingNoticeKind; key: string; subject: string; body: string }

const DAY = 86_400_000;
const TRIAL_NOTICE_DAYS = 3;
const DUNNING_MAX = 3;
const DUNNING_GAP_DAYS = 3;
const SITE = "https://visionxixlabs.com";
/** Choosing a plan happens on Plans; the card, open invoices and resuming a plan live in the billing portal on Invoices. */
const PLANS_URL = `${SITE}/control/plans`;
const BILLING_URL = `${SITE}/control/usage-billing?tab=invoices`;
/** A recovery is only confirmed for a failed-payment notice sent within about one billing cycle. */
const RECOVERY_WINDOW_DAYS = 35;

const day = (d: Date) => d.toISOString().slice(0, 10);
const human = (d: Date) => d.toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" });

export function planBillingNotices(plans: readonly BillingPlanRow[], sent: readonly SentNotice[], now: Date): PlannedNotice[] {
  const out: PlannedNotice[] = [];
  const history = (org: string, kind: BillingNoticeKind, key: string) => sent.filter((s) => s.organizationId === org && s.kind === kind && s.key === key);
  for (const p of plans) {
    if (p.status === "trialing" && p.trialEndsAt) {
      const left = p.trialEndsAt.getTime() - now.getTime();
      const key = `trial:${day(p.trialEndsAt)}`;
      if (left > 0 && left <= TRIAL_NOTICE_DAYS * DAY && history(p.organizationId, "trial_ending", key).length === 0) {
        out.push({
          organizationId: p.organizationId, kind: "trial_ending", key,
          subject: "Your V19 trial ends soon",
          body: `Your V19 trial ends on ${human(p.trialEndsAt)} (UTC). To keep using V19 after that, choose a plan here: ${PLANS_URL}\n\nIf you'd rather not continue, you don't need to do anything. Reply to this email if you have questions.`,
        });
      }
    }
    if (p.status === "past_due") {
      const key = `past_due:${p.currentPeriodEndsAt ? day(p.currentPeriodEndsAt) : "none"}`;
      const prior = history(p.organizationId, "payment_failed", key);
      const last = prior.reduce<number>((m, s) => Math.max(m, s.sentAt.getTime()), 0);
      if (prior.length < DUNNING_MAX && now.getTime() - last >= DUNNING_GAP_DAYS * DAY) {
        const finalReminder = prior.length === DUNNING_MAX - 1;
        out.push({
          organizationId: p.organizationId, kind: "payment_failed", key,
          subject: prior.length === 0 ? "Your V19 payment didn't go through" : finalReminder ? "Last reminder: please update your V19 payment method" : "Reminder: please update your V19 payment method",
          body: `The latest payment for your V19 plan didn't go through. A workspace owner or admin can update the card or pay the open invoice in the billing portal here: ${BILLING_URL}\n\nIf your bank declined it, they can usually tell you why.${finalReminder ? " This is the last automatic reminder we'll send about this payment." : ""} Reply to this email if something looks wrong.`,
        });
      }
    }
    if (p.cancelAtPeriodEnd && p.currentPeriodEndsAt && p.currentPeriodEndsAt.getTime() > now.getTime() && p.status !== "canceled") {
      const key = `cancel:${day(p.currentPeriodEndsAt)}`;
      if (history(p.organizationId, "cancellation_scheduled", key).length === 0) {
        out.push({
          organizationId: p.organizationId, kind: "cancellation_scheduled", key,
          subject: "Your V19 plan is set to cancel",
          body: `Your V19 plan is set to cancel on ${human(p.currentPeriodEndsAt)} (UTC). You keep full access until then. If you change your mind, a workspace owner or admin can resume it in the billing portal before that date: ${BILLING_URL}\n\nIf you have a minute, reply and tell us what we could do better.`,
        });
      }
    }
    if (p.status === "active") {
      const failed = sent.filter((s) => s.organizationId === p.organizationId && s.kind === "payment_failed" && now.getTime() - s.sentAt.getTime() <= RECOVERY_WINDOW_DAYS * DAY);
      const latest = failed.reduce<SentNotice | null>((m, s) => (!m || s.sentAt.getTime() > m.sentAt.getTime() ? s : m), null);
      const key = latest ? `recovered:${latest.key}` : "";
      if (latest && history(p.organizationId, "payment_recovered", key).length === 0) {
        out.push({
          organizationId: p.organizationId, kind: "payment_recovered", key,
          subject: "Your V19 payment went through",
          body: `Good news: the payment for your V19 plan went through and your plan is active again. There's nothing else you need to do.\n\nThanks for sorting it out. Your receipts and invoices are here whenever you need them: ${BILLING_URL}`,
        });
      }
    }
  }
  return out;
}

/** Reads a `billing_notice_sent` audit row's metadata back into a SentNotice, or null. */
export function parseSentNotice(metadata: unknown, createdAt: Date): SentNotice | null {
  const m = metadata && typeof metadata === "object" ? (metadata as Record<string, unknown>) : null;
  if (!m || typeof m.organizationId !== "string" || typeof m.key !== "string") return null;
  const kind = BILLING_NOTICE_KINDS.find((k) => k === m.kind);
  if (!kind) return null;
  return { organizationId: m.organizationId, kind, key: m.key, sentAt: createdAt };
}
