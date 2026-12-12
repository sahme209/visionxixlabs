/**
 * Server read for the desktop app's Settings → Usage & billing statement: the parts of the cockpit's
 * "This month so far" that /api/desktop/usage-summary did not already carry. Settled AI cost and
 * pending calls, the paid services list (owners and admins only), the credit packs on sale and the
 * card side of the month's receipt (the same lines as the cockpit's "<Month> receipt").
 * Each source is optional: one that cannot be read is null, never zero.
 */
import { prisma } from "@/lib/db";
import { ADD_ON_CATALOG, findAddOn, isCommitmentSku, isOfferedAddOn } from "@/lib/billing/addOnCatalog";
import { CREDIT_INVOICE } from "@/lib/billing/creditInvoiceTerms";
import { hasAppliedCreditPayment } from "@/lib/billing/creditPaymentEvidence";
import { buildMonthReceipt } from "@/lib/billing/monthReceipt";
import { isSelfServiceBillingEnabled } from "@/lib/billing/publicPlanCatalog";
import { creditCheckoutMode } from "@/lib/billing/stripeHelper";
import { paidServicesSummary } from "@/lib/billing/paidServicesSummary";
import { listAuditorRooms } from "@/lib/compliance/auditorRoomStore";
import { listManagedServers } from "@/lib/hosting/managedServerStore";
import { listArchivedWindows, sealedArchiveStatus } from "@/lib/audit/sealedArchiveStore";
import type { DesktopCardReceipt, DesktopStatementExtras } from "@/lib/desktop/desktopBillingSummary";

export async function readDesktopStatementExtras(organizationId: string, opts: { canManageBilling: boolean; now: Date }): Promise<Omit<DesktopStatementExtras, "savingsCents">> {
  const { now } = opts;
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const ai = await Promise.all([
    prisma.usageEvent.aggregate({ where: { organizationId, eventKind: "ai_invocation", billingStatus: "settled", createdAt: { gte: start } }, _sum: { billedCents: true } }),
    prisma.usageEvent.count({ where: { organizationId, eventKind: "ai_invocation", billingStatus: "pending", createdAt: { gte: start } } }),
  ]).then(([settled, pendingCalls]) => ({ settledCents: settled._sum.billedCents ?? 0, pendingCalls })).catch(() => null);

  // Same three sources and the same rule as the cockpit page: a source that can't be read is left out.
  const paidServices = !opts.canManageBilling ? null : paidServicesSummary({
    rooms: await listAuditorRooms(organizationId, null, now).catch(() => []),
    servers: await listManagedServers(organizationId, now).catch(() => []),
    archive: await (async () => {
      const status = await sealedArchiveStatus(organizationId, now);
      const listed = status.state === "not_started" ? { total: 0 } : await listArchivedWindows(organizationId, 1);
      return { state: status.state, activeUntil: status.activeUntil?.toISOString() ?? null, windows: listed.total };
    })().catch(() => null),
  }, now);

  const open = isSelfServiceBillingEnabled() && creditCheckoutMode() !== null;
  const packs = creditPacksOnSale();
  return { ai, paidServices, credit: { open, packs }, receipt: await readCardReceipt(organizationId, start) };
}

/** The credit packs on sale, cheapest first (the same list the cockpit's Add credit tab shows). */
export function creditPacksOnSale(): { sku: string; priceCents: number; creditCents: number; bonusCents: number }[] {
  return ADD_ON_CATALOG
    .filter((a) => a.category === "ai_credits" && isOfferedAddOn(a) && !isCommitmentSku(a.sku))
    .sort((a, b) => a.priceCents - b.priceCents)
    .map((a) => ({ sku: a.sku, priceCents: a.priceCents, creditCents: a.deliveredAICreditsCents, bonusCents: a.bonusAICreditsCents ?? 0 }));
}

/** Same purchases and rules as the cockpit page: this month's purchases, and the 12 newest that have their own row there. */
async function readCardReceipt(organizationId: string, start: Date): Promise<DesktopCardReceipt> {
  const read = await Promise.all([
    prisma.addOnPurchase.findMany({ where: { organizationId, createdAt: { gte: start } }, orderBy: { createdAt: "asc" }, take: 200, select: { id: true, sku: true, pricePaidCents: true, refundedAmountCents: true, status: true, appliedAt: true, createdAt: true } }),
    prisma.addOnPurchase.findMany({ where: { organizationId }, orderBy: { createdAt: "desc" }, take: 12, select: { id: true } }),
  ]).catch(() => null);
  const receipt = buildMonthReceipt({
    purchases: read ? read[0].map((p) => ({ id: p.id, name: findAddOn(p.sku)?.displayName ?? p.sku.replaceAll("_", " "), status: p.status, pricePaidCents: p.pricePaidCents, refundedAmountCents: p.refundedAmountCents, createdAt: p.createdAt, onInvoice: p.sku === CREDIT_INVOICE.sku, confirmed: hasAppliedCreditPayment(p) })) : null,
    aiSettledCents: null, servicesChargedCents: undefined,
  });
  const listed = new Set(read?.[1].map((row) => row.id) ?? []);
  return { read: receipt.cardRead, lines: receipt.card.map((line) => ({ id: line.key, label: line.label, detail: line.detail, amount: line.amount, listed: listed.has(line.key) })), cardCents: receipt.cardCents, invoicedCents: receipt.invoicedCents };
}
