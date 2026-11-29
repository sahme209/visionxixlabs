import "server-only";
import { prisma } from "@/lib/db";
import { readProductionServiceUsage } from "./productionServiceUsage";
import { SWITCH_CREDIT, companyDomain, decideSwitchCredit } from "./switchCredit";

const addMonths = (d: Date, n: number) => { const x = new Date(d); x.setUTCMonth(x.getUTCMonth() + n); return x; };
const previousMonth = (now: Date) => addMonths(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)), -1).toISOString().slice(0, 7);
const grantedBy = (domain: string) => `system:switch_credit:${domain}`;

export interface SwitchCreditRunResult { month: string; considered: number; granted: number; skipped: Record<string, number> }

/**
 * Monthly: for last month, grants $500 of switch credit to each workspace that ran 5+ production
 * services, within the program rules. Idempotent: one row per workspace and month
 * (idempotencyKey switch_<month>), and one company domain can only ever earn grants in one workspace.
 */
export async function runSwitchCreditGrants(now = new Date()): Promise<SwitchCreditRunResult> {
  const month = previousMonth(now);
  const result: SwitchCreditRunResult = { month, considered: 0, granted: 0, skipped: {} };
  if (process.env.AXIOM_SWITCH_CREDIT_DISABLED === "true" || month < SWITCH_CREDIT.firstMonth) return result;
  const start = new Date(`${month}-01T00:00:00Z`), end = addMonths(start, 1);
  const orgs = await prisma.deploymentExecution.groupBy({ by: ["organizationId"], where: { createdAt: { gte: start, lt: end } } });
  for (const { organizationId } of orgs) {
    result.considered++;
    const skip = (reason: string) => { result.skipped[reason] = (result.skipped[reason] ?? 0) + 1; };
    try {
      const usage = await readProductionServiceUsage(organizationId, month);
      const owner = await prisma.orgMembership.findFirst({ where: { organizationId, role: "owner", acceptedAt: { not: null } }, orderBy: { createdAt: "asc" }, select: { userId: true } });
      const user = owner ? await prisma.user.findUnique({ where: { id: owner.userId }, select: { email: true, emailVerifiedAt: true } }) : null;
      const domain = companyDomain(user?.email, !!user?.emailVerifiedAt);
      const [mine, elsewhere] = await Promise.all([
        prisma.addOnPurchase.findMany({ where: { organizationId, sku: SWITCH_CREDIT.sku }, select: { periodMonth: true } }),
        domain ? prisma.addOnPurchase.count({ where: { sku: SWITCH_CREDIT.sku, purchasedBy: grantedBy(domain), NOT: { organizationId } } }) : Promise.resolve(0),
      ]);
      const decision = decideSwitchCredit({ month, productionServices: usage.services, domain, grantedMonths: mine.map((m) => m.periodMonth), domainGrantedToAnotherWorkspace: elsewhere > 0 });
      if (!decision.grant) { skip(decision.reason); continue; }
      const appliedAt = new Date();
      await prisma.addOnPurchase.create({
        data: {
          organizationId, sku: SWITCH_CREDIT.sku, pricePaidCents: 0, deliveredAICreditsCents: decision.cents, deliveredSeats: 0, deliveredConnectors: 0,
          validFor: "permanent", periodMonth: month, status: "paid", idempotencyKey: `switch_${month}`, purchasedBy: grantedBy(domain!),
          correlationId: `switch_credit_${organizationId}_${month}`, appliedAt, expiresAt: addMonths(appliedAt, SWITCH_CREDIT.validityMonths),
        },
      });
      result.granted++;
    } catch (error) {
      // A concurrent run already granted this month (unique idempotency key) or a read failed; never double-grant.
      skip(error && typeof error === "object" && "code" in error && error.code === "P2002" ? "already_granted_for_month" : "error");
    }
  }
  return result;
}
