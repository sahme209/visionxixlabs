/** Reads sign-up sources and what those people went on to do, for /founder/channels. Founder only; read-only. */
import "server-only";
import { prisma } from "@/lib/db";
import { PUBLIC_PLAN_CATALOG } from "@/lib/billing/publicPlanCatalog";
import { decodeChannel, SIGNUP_SOURCE_AUDIT_ACTION } from "@/lib/growth/firstTouch";
import { channelQuality, type ChannelQuality, type SignupRecord, type UserOutcome } from "./channelQuality";

const DAY = 86_400_000;
const paidTier = (tier: string) => (PUBLIC_PLAN_CATALOG.find((p) => p.id === tier)?.monthlyPricePerUserCents ?? 0) > 0;

export async function readChannelQuality(now = new Date(), days = 180): Promise<ChannelQuality | null> {
  try {
    const since = new Date(now.getTime() - days * DAY), d365 = new Date(now.getTime() - 365 * DAY);
    const logs = await prisma.auditLog.findMany({ where: { action: SIGNUP_SOURCE_AUDIT_ACTION, createdAt: { gte: since } }, select: { createdAt: true, metadata: true }, take: 20_000 });
    const records: SignupRecord[] = logs.flatMap((l) => {
      const m = (l.metadata ?? {}) as Record<string, unknown>;
      const channel = decodeChannel(m.channel);
      if (typeof m.userId !== "string" || !channel) return [];
      return [{ userId: m.userId, at: l.createdAt.toISOString(), channel, landing: typeof m.landing === "string" ? m.landing.slice(0, 120) : "/", campaign: typeof m.campaign === "string" ? m.campaign.slice(0, 64) : null }];
    });
    const userIds = [...new Set(records.map((r) => r.userId))];
    const memberships = userIds.length ? await prisma.orgMembership.findMany({ where: { userId: { in: userIds } }, select: { userId: true, organizationId: true }, take: 50_000 }) : [];
    const orgs = [...new Set(memberships.map((m) => m.organizationId))];
    const [deploys, plans, addOns, settlements] = orgs.length ? await Promise.all([
      prisma.deploymentExecution.groupBy({ by: ["organizationId"], where: { organizationId: { in: orgs } }, _count: { _all: true } }),
      prisma.tenantBillingPlan.findMany({ where: { organizationId: { in: orgs } }, select: { organizationId: true, tier: true, status: true } }),
      prisma.addOnPurchase.groupBy({ by: ["organizationId"], where: { organizationId: { in: orgs }, status: { in: ["paid", "partially_refunded", "refunded"] }, createdAt: { gte: d365 } }, _sum: { pricePaidCents: true, refundedAmountCents: true } }),
      prisma.aIUsageBillingSettlement.groupBy({ by: ["organizationId"], where: { organizationId: { in: orgs }, status: "submitted", createdAt: { gte: d365 } }, _sum: { amountCents: true } }),
    ]) : [[], [], [], []];
    const deployed = new Set(deploys.filter((d) => d._count._all > 0).map((d) => d.organizationId));
    const paid = new Map<string, number>();
    for (const a of addOns) paid.set(a.organizationId, (paid.get(a.organizationId) ?? 0) + (a._sum.pricePaidCents ?? 0) - (a._sum.refundedAmountCents ?? 0));
    for (const s of settlements) paid.set(s.organizationId, (paid.get(s.organizationId) ?? 0) + (s._sum.amountCents ?? 0));
    const onPaidPlan = new Set(plans.filter((p) => p.status === "active" && paidTier(p.tier)).map((p) => p.organizationId));
    // Money and paying count once per workspace, under whichever recorded member signed up first.
    const signedUpAt = new Map<string, string>();
    for (const r of records) if (!signedUpAt.has(r.userId) || r.at < signedUpAt.get(r.userId)!) signedUpAt.set(r.userId, r.at);
    const credited = new Map<string, string>();
    for (const m of memberships) {
      const cur = credited.get(m.organizationId);
      const at = signedUpAt.get(m.userId) ?? "";
      if (!cur || at < (signedUpAt.get(cur) ?? "") || (at === signedUpAt.get(cur) && m.userId < cur)) credited.set(m.organizationId, m.userId);
    }
    const outcomes = new Map<string, UserOutcome>();
    for (const m of memberships) {
      const o = outcomes.get(m.userId) ?? { workspace: false, deployed: false, paying: false, paidCents: 0 };
      const cents = Math.max(0, paid.get(m.organizationId) ?? 0);
      o.workspace = true;
      if (deployed.has(m.organizationId)) o.deployed = true;
      if (credited.get(m.organizationId) === m.userId) {
        if (onPaidPlan.has(m.organizationId) || cents > 0) o.paying = true;
        o.paidCents += cents;
      }
      outcomes.set(m.userId, o);
    }
    return channelQuality(records, outcomes, days);
  } catch {
    return null;
  }
}
