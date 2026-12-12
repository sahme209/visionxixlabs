import "server-only";
import { prisma } from "@/lib/db";
import { findAddOn } from "./addOnCatalog";
import { CREDIT_INVOICE } from "./creditInvoiceTerms";
import { hasAppliedCreditPayment } from "./creditPaymentEvidence";
import { buildMonthReceipt, type MonthReceipt } from "./monthReceipt";
import { readProductionServiceUsage } from "./productionServiceUsage";

/**
 * One calendar month's receipt (UTC) for a workspace: that month's purchases, settled AI usage
 * and production services charged. Each source is read on its own; one that fails is passed on
 * as unread so its amount shows "Unavailable" and its total is withheld, never zero.
 */
export async function readMonthReceipt(organizationId: string, month: { key: string; start: Date; end: Date }): Promise<MonthReceipt> {
  const range = { gte: month.start, lt: month.end };
  const [purchases, ai, services] = await Promise.all([
    prisma.addOnPurchase.findMany({ where: { organizationId, createdAt: range }, orderBy: { createdAt: "asc" }, take: 200, select: { id: true, sku: true, pricePaidCents: true, refundedAmountCents: true, status: true, appliedAt: true, createdAt: true } }).catch(() => null),
    prisma.usageEvent.aggregate({ where: { organizationId, eventKind: "ai_invocation", billingStatus: "settled", createdAt: range }, _sum: { billedCents: true } }).catch(() => null),
    readProductionServiceUsage(organizationId, month.key).catch(() => null),
  ]);
  return buildMonthReceipt({
    purchases: purchases === null ? null : purchases.map((p) => ({ id: p.id, name: findAddOn(p.sku)?.displayName ?? p.sku.replaceAll("_", " "), status: p.status, pricePaidCents: p.pricePaidCents, refundedAmountCents: p.refundedAmountCents, createdAt: p.createdAt, onInvoice: p.sku === CREDIT_INVOICE.sku, confirmed: hasAppliedCreditPayment(p) })),
    aiSettledCents: ai === null ? null : ai._sum.billedCents ?? 0,
    servicesChargedCents: services ? services.chargedCents : null,
  });
}
