/**
 * Server read for the desktop app's Settings → Plan & usage statement: the parts of the cockpit's
 * "This month so far" that /api/desktop/usage-summary did not already carry. Settled AI cost and
 * pending calls, the paid services list (owners and admins only) and the credit packs on sale.
 * Each source is optional: one that cannot be read is null, never zero.
 */
import { prisma } from "@/lib/db";
import { ADD_ON_CATALOG, isCommitmentSku, isOfferedAddOn } from "@/lib/billing/addOnCatalog";
import { isSelfServiceBillingEnabled } from "@/lib/billing/publicPlanCatalog";
import { creditCheckoutMode } from "@/lib/billing/stripeHelper";
import { paidServicesSummary } from "@/lib/billing/paidServicesSummary";
import { listAuditorRooms } from "@/lib/compliance/auditorRoomStore";
import { listManagedServers } from "@/lib/hosting/managedServerStore";
import { listArchivedWindows, sealedArchiveStatus } from "@/lib/audit/sealedArchiveStore";
import type { DesktopStatementExtras } from "@/lib/desktop/desktopBillingSummary";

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
  const packs = ADD_ON_CATALOG
    .filter((a) => a.category === "ai_credits" && isOfferedAddOn(a) && !isCommitmentSku(a.sku))
    .sort((a, b) => a.priceCents - b.priceCents)
    .map((a) => ({ sku: a.sku, priceCents: a.priceCents, creditCents: a.deliveredAICreditsCents, bonusCents: a.bonusAICreditsCents ?? 0 }));
  return { ai, paidServices, credit: { open, packs } };
}
