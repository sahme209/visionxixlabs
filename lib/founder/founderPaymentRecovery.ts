/**
 * Reads failed-payment recovery: V19's own billing notices of the last 90 days and the status of each
 * plan they were about. Read-only; a failed read returns null so the page says so.
 */
import "server-only";
import { prisma } from "@/lib/db";
import { BILLING_NOTICE_ACTION, parseSentNotice, type SentNotice } from "@/lib/billing/billingNotices";
import { planForStripeTier } from "@/lib/billing/planRegistry";
import { paymentRecovery, RECOVERY_WINDOW_DAYS, type PaymentRecovery, type PlanNow } from "./paymentRecovery";

const DAY = 86_400_000;

/** Monthly plan money in cents, or null when the tier or its price isn't known. */
export function planMonthlyCents(tier: string, seats: number | null): number | null {
  try {
    const cents = planForStripeTier(tier).monthlyPriceCents;
    return cents && cents > 0 ? cents * Math.max(1, seats ?? 1) : null;
  } catch {
    return null;
  }
}

export async function readPaymentRecovery(now = new Date()): Promise<PaymentRecovery | null> {
  try {
    // A recovery is confirmed up to 35 days after the failure, so read a little past the window.
    const rows = await prisma.auditLog.findMany({ where: { action: BILLING_NOTICE_ACTION, createdAt: { gte: new Date(now.getTime() - (RECOVERY_WINDOW_DAYS + 40) * DAY) } }, take: 5_000, select: { createdAt: true, metadata: true } });
    const notices = rows.map((r) => parseSentNotice(r.metadata, r.createdAt)).filter((n): n is SentNotice => n !== null && (n.kind === "payment_failed" || n.kind === "payment_recovered"));
    const orgs = [...new Set(notices.map((n) => n.organizationId))];
    const plans = orgs.length ? await prisma.tenantBillingPlan.findMany({ where: { organizationId: { in: orgs } }, select: { organizationId: true, tier: true, status: true, seatQuantity: true } }) : [];
    const byOrg = new Map<string, PlanNow>(plans.map((p) => [p.organizationId, { status: p.status, monthlyCents: planMonthlyCents(p.tier, p.seatQuantity) }]));
    return paymentRecovery(notices, byOrg, now);
  } catch {
    return null;
  }
}
