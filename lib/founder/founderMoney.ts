/**
 * Reads every payment for the founder's money-by-month view. Read-only; a failed read returns
 * null so the page says so instead of guessing.
 */
import "server-only";
import { saasMetrics, type SaasMetrics } from "./saasMetrics";
import { prisma } from "@/lib/db";
import { monthlyMoney, type MonthlyMoney, type Payment } from "./monthlyMoney";
import { revenueMovement, type RevenueMovement } from "./revenueMovement";
import { cohortRetention, type CohortRetention } from "./cohorts";

const CAP = 50_000;

export async function readMonthlyMoney(now = new Date()): Promise<{ money: MonthlyMoney; movement: RevenueMovement; saas: SaasMetrics; cohorts: CohortRetention; testMode: boolean; capped: boolean } | null> {
  try {
    const [addOns, settlements, supporters] = await Promise.all([
      prisma.addOnPurchase.findMany({ where: { status: { in: ["paid", "partially_refunded", "refunded"] } }, select: { organizationId: true, pricePaidCents: true, refundedAmountCents: true, refundedAt: true, createdAt: true }, take: CAP }),
      prisma.aIUsageBillingSettlement.findMany({ where: { status: "submitted" }, select: { organizationId: true, amountCents: true, submittedAt: true, createdAt: true }, take: CAP }),
      prisma.foundingSupporterPurchase.findMany({ where: { status: { in: ["paid", "partially_refunded", "refunded"] } }, select: { amountCents: true, refundedAmountCents: true, paidAt: true, refundedAt: true, createdAt: true }, take: CAP }),
    ]);
    const payments: Payment[] = [
      ...addOns.map((a) => ({ source: "credits" as const, at: a.createdAt.toISOString(), cents: a.pricePaidCents, refundedCents: a.refundedAmountCents, refundedAt: a.refundedAt?.toISOString() ?? null, org: a.organizationId })),
      ...settlements.map((s) => ({ source: "usage" as const, at: (s.submittedAt ?? s.createdAt).toISOString(), cents: s.amountCents, refundedCents: 0, refundedAt: null, org: s.organizationId })),
      ...supporters.map((s) => ({ source: "supporters" as const, at: (s.paidAt ?? s.createdAt).toISOString(), cents: s.amountCents, refundedCents: s.refundedAmountCents, refundedAt: s.refundedAt?.toISOString() ?? null, org: null })),
    ];
    return {
      money: monthlyMoney(payments, now),
      movement: revenueMovement(payments, now),
      saas: saasMetrics(payments, now),
      cohorts: cohortRetention(payments, now),
      testMode: (process.env.STRIPE_SECRET_KEY ?? "").startsWith("sk_test_"),
      capped: [addOns, settlements, supporters].some((r) => r.length >= CAP),
    };
  } catch {
    return null;
  }
}
