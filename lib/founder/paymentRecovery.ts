/**
 * Failed-payment recovery (pure), the number dunning tools like Baremetrics Recover lead with: of the
 * plans whose payment failed in the last 90 days, how many are paying again, how many are still
 * failing and how many were lost, with the monthly plan money each stands for. Built from the
 * billing notices V19 sends on its own (`billing_notice_sent`: payment_failed, payment_recovered) and
 * each plan's status now. A plan whose price isn't known counts in the numbers but not in the money.
 */
import type { SentNotice } from "@/lib/billing/billingNotices";

export const RECOVERY_WINDOW_DAYS = 90;
const DAY = 86_400_000;

export type RecoveryState = "recovered" | "failing" | "lost";
export const RECOVERY_TEXT: Record<RecoveryState, string> = { recovered: "Paying again", failing: "Still failing", lost: "Lost" };

export interface PlanNow { status: string; monthlyCents: number | null }

export interface FailedPayment {
  organizationId: string;
  failedAt: string;
  state: RecoveryState;
  /** When V19 confirmed the payment went through; null when not confirmed by a notice. */
  recoveredAt: string | null;
  /** Reminders V19 sent for this failure (1 to 3). */
  reminders: number;
  monthlyCents: number | null;
}

export interface PaymentRecovery {
  failures: FailedPayment[];
  counts: Record<RecoveryState, number>;
  /** Paying again over failures that are decided (paying again or lost); null with none decided. */
  recoveryRate: number | null;
  money: Record<RecoveryState, number>;
  /** Plans whose price isn't known, left out of the money. */
  unpriced: number;
  /** Median days from the first notice to the confirmed recovery; null with none confirmed. */
  medianDaysToRecover: number | null;
}

const PAYING = new Set(["active", "trialing"]);

export function paymentRecovery(notices: readonly SentNotice[], plans: ReadonlyMap<string, PlanNow>, now: Date): PaymentRecovery {
  const since = now.getTime() - RECOVERY_WINDOW_DAYS * DAY;
  const groups = new Map<string, SentNotice[]>();
  for (const n of notices) {
    if (n.kind !== "payment_failed") continue;
    const id = `${n.organizationId}\u0000${n.key}`;
    groups.set(id, [...(groups.get(id) ?? []), n]);
  }
  const recoveredBy = new Map(notices.filter((n) => n.kind === "payment_recovered").map((n) => [`${n.organizationId}\u0000${n.key.replace(/^recovered:/, "")}`, n.sentAt]));

  const failures: FailedPayment[] = [];
  for (const [id, sent] of groups) {
    const first = sent.reduce((a, b) => (b.sentAt < a.sentAt ? b : a));
    if (first.sentAt.getTime() < since) continue;
    const plan = plans.get(first.organizationId);
    const recoveredAt = recoveredBy.get(id) ?? null;
    const state: RecoveryState = recoveredAt || (plan && PAYING.has(plan.status)) ? "recovered" : plan?.status === "past_due" ? "failing" : "lost";
    failures.push({ organizationId: first.organizationId, failedAt: first.sentAt.toISOString(), state, recoveredAt: recoveredAt?.toISOString() ?? null, reminders: sent.length, monthlyCents: plan?.monthlyCents ?? null });
  }
  failures.sort((a, b) => Date.parse(b.failedAt) - Date.parse(a.failedAt));

  const counts: Record<RecoveryState, number> = { recovered: 0, failing: 0, lost: 0 };
  const money: Record<RecoveryState, number> = { recovered: 0, failing: 0, lost: 0 };
  let unpriced = 0;
  for (const f of failures) {
    counts[f.state]++;
    if (f.monthlyCents && f.monthlyCents > 0) money[f.state] += f.monthlyCents;
    else unpriced++;
  }
  const decided = counts.recovered + counts.lost;
  const days = failures.filter((f) => f.recoveredAt).map((f) => (Date.parse(f.recoveredAt!) - Date.parse(f.failedAt)) / DAY).sort((a, b) => a - b);
  const median = days.length ? (days.length % 2 ? days[(days.length - 1) / 2] : (days[days.length / 2 - 1] + days[days.length / 2]) / 2) : null;
  return {
    failures, counts, money, unpriced,
    recoveryRate: decided > 0 ? Math.round((counts.recovered / decided) * 1000) / 1000 : null,
    medianDaysToRecover: median === null ? null : Math.round(median * 10) / 10,
  };
}
