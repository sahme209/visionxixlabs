import "server-only";
import { prisma } from "@/lib/db";
import { COMMITMENT_SKUS } from "./addOnCatalog";

/** The end of the workspace's current annual commitment (12 months after its latest paid commitment), or null. */
export async function readCommitmentActiveUntil(organizationId: string, now = new Date()): Promise<Date | null> {
  const latest = await prisma.addOnPurchase.findFirst({
    where: { organizationId, sku: { in: [...COMMITMENT_SKUS] }, status: { in: ["paid", "partially_refunded"] }, refundedAt: null, appliedAt: { not: null } },
    orderBy: { appliedAt: "desc" }, select: { appliedAt: true },
  });
  if (!latest?.appliedAt) return null;
  const until = new Date(latest.appliedAt);
  until.setUTCFullYear(until.getUTCFullYear() + 1);
  return until > now ? until : null;
}
