import "server-only";
import { prisma } from "@/lib/db";
import { companyDomain } from "@/lib/billing/switchCredit";
import { isOfferedAddOn, findAddOn } from "@/lib/billing/addOnCatalog";
import { REFERRAL, decideReferralReward, settledPaidCents } from "./referral";

const addMonths = (d: Date, n: number) => { const x = new Date(d); x.setUTCMonth(x.getUTCMonth() + n); return x; };
/** Acceptances older than this can no longer earn a reward. */
const ACCEPTANCE_WINDOW_DAYS = 365;

export interface ReferralCreditRunResult { considered: number; grantedReferred: number; grantedReferrer: number; skipped: Record<string, number> }

async function ownerDomain(organizationId: string): Promise<string | null> {
  const owner = await prisma.orgMembership.findFirst({ where: { organizationId, role: "owner", acceptedAt: { not: null } }, orderBy: { createdAt: "asc" }, select: { userId: true } });
  const user = owner ? await prisma.user.findUnique({ where: { id: owner.userId }, select: { email: true, emailVerifiedAt: true } }) : null;
  return companyDomain(user?.email, !!user?.emailVerifiedAt);
}

/**
 * Daily: pays out referral rewards whose conditions are met (see lib/growth/referral.ts).
 * Idempotent: the invited workspace's row uses idempotencyKey `referral_joined`, the inviting
 * workspace's row `referral_<invited workspace>`, both unique per workspace.
 */
export async function runReferralCreditGrants(now = new Date()): Promise<ReferralCreditRunResult> {
  const result: ReferralCreditRunResult = { considered: 0, grantedReferred: 0, grantedReferrer: 0, skipped: {} };
  if (process.env.AXIOM_REFERRAL_CREDIT_DISABLED === "true") return result;
  const skip = (reason: string) => { result.skipped[reason] = (result.skipped[reason] ?? 0) + 1; };
  const accepted = await prisma.auditLog.findMany({
    where: { action: REFERRAL.acceptedAuditAction, createdAt: { gte: new Date(now.getTime() - ACCEPTANCE_WINDOW_DAYS * 86_400_000) } },
    select: { metadata: true }, orderBy: { createdAt: "asc" }, take: 5_000,
  });
  const seen = new Set<string>();
  for (const row of accepted) {
    const m = (row.metadata ?? {}) as Record<string, unknown>;
    const referred = typeof m.organizationId === "string" ? m.organizationId : null;
    const referrer = typeof m.referrerOrganizationId === "string" ? m.referrerOrganizationId : null;
    if (!referred || !referrer || seen.has(referred)) continue;
    seen.add(referred);
    result.considered++;
    try {
      const [payments, grants, referrerGrants] = await Promise.all([
        prisma.addOnPurchase.findMany({ where: { organizationId: referred, parentPurchaseId: null, pricePaidCents: { gt: 0 } }, select: { sku: true, pricePaidCents: true, refundedAmountCents: true, status: true, appliedAt: true } }),
        prisma.addOnPurchase.findMany({ where: { sku: REFERRAL.sku, OR: [{ organizationId: referred, idempotencyKey: "referral_joined" }, { organizationId: referrer, idempotencyKey: `referral_${referred}` }] }, select: { organizationId: true } }),
        prisma.addOnPurchase.count({ where: { organizationId: referrer, sku: REFERRAL.sku, NOT: { idempotencyKey: "referral_joined" } } }),
      ]);
      const settled = settledPaidCents(payments.filter((p) => { const a = findAddOn(p.sku); return !!a && isOfferedAddOn(a); }), now);
      const [referredDomain, referrerDomain] = settled >= REFERRAL.minPaidCents ? await Promise.all([ownerDomain(referred), ownerDomain(referrer)]) : [null, null];
      const decision = decideReferralReward({
        referredOrganizationId: referred, referrerOrganizationId: referrer,
        sameCompanyDomain: !!referredDomain && referredDomain === referrerDomain,
        settledPaidCents: settled,
        referredAlreadyRewarded: grants.some((g) => g.organizationId === referred),
        referrerAlreadyRewardedForThis: grants.some((g) => g.organizationId === referrer),
        referrerRewardCount: referrerGrants,
      });
      if (!decision.grant) { skip(decision.reason); continue; }
      const appliedAt = new Date();
      const row = (organizationId: string, idempotencyKey: string) => ({
        organizationId, sku: REFERRAL.sku, pricePaidCents: 0, deliveredAICreditsCents: REFERRAL.rewardCents, deliveredSeats: 0, deliveredConnectors: 0,
        validFor: "permanent", periodMonth: appliedAt.toISOString().slice(0, 7), status: "paid", idempotencyKey, purchasedBy: REFERRAL.grantedBy,
        correlationId: `referral_${referred}`, appliedAt, expiresAt: addMonths(appliedAt, REFERRAL.validityMonths),
      });
      if (decision.referred) { await prisma.addOnPurchase.create({ data: row(referred, "referral_joined") }); result.grantedReferred++; }
      if (decision.referrer) { await prisma.addOnPurchase.create({ data: row(referrer, `referral_${referred}`) }); result.grantedReferrer++; }
    } catch (error) {
      // A concurrent run already granted (unique idempotency key) or a read failed; never double-grant.
      skip(error && typeof error === "object" && "code" in error && error.code === "P2002" ? "already_rewarded" : "error");
    }
  }
  return result;
}
