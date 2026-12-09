/**
 * Reads what lib/billing/spendByPerson.ts sums: one month's AI usage events grouped by who
 * started them and whether their cost has settled, plus the workspace's current members.
 * Never throws; null = something couldn't be read, so the panel says so instead of guessing.
 */
import { prisma } from "@/lib/db";
import { spendByPerson, type SpendByPerson, type SpendRow } from "@/lib/billing/spendByPerson";

export async function readSpendByPerson(orgId: string, since: Date, until?: Date, when?: string): Promise<SpendByPerson | null> {
  try {
    const [groups, memberships] = await Promise.all([
      prisma.usageEvent.groupBy({ by: ["triggeredBy", "billingStatus"], where: { organizationId: orgId, eventKind: "ai_invocation", createdAt: until ? { gte: since, lt: until } : { gte: since } }, _sum: { billedCents: true }, _count: { _all: true } }),
      prisma.orgMembership.findMany({ where: { organizationId: orgId, acceptedAt: { not: null } }, select: { userId: true }, take: 5000 }),
    ]);
    if (memberships.length >= 5000) return null;
    const users = await prisma.user.findMany({ where: { id: { in: memberships.map((m) => m.userId) } }, select: { id: true, email: true } });
    const rows = new Map<string, SpendRow>();
    for (const g of groups) {
      const key = g.triggeredBy ?? "";
      const row = rows.get(key) ?? { triggeredBy: g.triggeredBy, settledCents: 0, settledCalls: 0, pendingCalls: 0 };
      // Only settled charges are money; pending calls are counted, failed ones are neither.
      if (g.billingStatus === "settled") { row.settledCents += g._sum?.billedCents ?? 0; row.settledCalls += g._count?._all ?? 0; }
      else if (g.billingStatus === "pending") row.pendingCalls += g._count?._all ?? 0;
      rows.set(key, row);
    }
    return spendByPerson({ when, rows: [...rows.values()], members: users.flatMap((u) => (u.email ? [{ userId: u.id, email: u.email }] : [])) });
  } catch {
    return null;
  }
}
