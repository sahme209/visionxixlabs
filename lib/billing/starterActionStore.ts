import "server-only";

import { prisma } from "@/lib/db";
import { starterBalance, starterGlobalMonthlyCap, type StarterBalance } from "./starterActions";

const monthOf = (now: Date) => now.toISOString().slice(0, 7);

async function usageByMonth(tx: Pick<typeof prisma, "starterAction">, organizationId: string) {
  const rows = await tx.starterAction.groupBy({ by: ["month"], where: { organizationId }, _count: { _all: true } });
  return rows.map((r) => ({ month: r.month, count: r._count._all }));
}

export async function readStarterBalance(organizationId: string, now = new Date()): Promise<StarterBalance> {
  return starterBalance(await usageByMonth(prisma, organizationId), monthOf(now));
}

/**
 * Claim one starter action before the model call. Serialized per workspace so two
 * concurrent calls can't both take the last action. A repeated correlation id reuses
 * its claim. Returns false when none are left.
 */
export async function claimStarterAction(input: { organizationId: string; userId: string; correlationId: string }, now = new Date()): Promise<boolean> {
  return prisma.$transaction(async (tx) => {
    // The global lock comes first in every claim, so the global cap is exact and locks can't deadlock.
    await tx.$executeRawUnsafe('SELECT pg_advisory_xact_lock(hashtext($1))', "starter:global");
    await tx.$executeRawUnsafe('SELECT pg_advisory_xact_lock(hashtext($1))', `starter:${input.organizationId}`);
    const existing = await tx.starterAction.findUnique({ where: { organizationId_correlationId: { organizationId: input.organizationId, correlationId: input.correlationId } }, select: { id: true } });
    if (existing) return true;
    if (starterBalance(await usageByMonth(tx, input.organizationId), monthOf(now)).total <= 0) return false;
    const cap = starterGlobalMonthlyCap();
    if (cap <= 0 || (await tx.starterAction.count({ where: { month: monthOf(now) } })) >= cap) return false;
    await tx.starterAction.create({ data: { organizationId: input.organizationId, userId: input.userId, correlationId: input.correlationId, month: monthOf(now) } });
    return true;
  }, { isolationLevel: "Serializable" });
}
