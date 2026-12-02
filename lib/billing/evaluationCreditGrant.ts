import "server-only";
import { prisma } from "@/lib/db";
import { companyDomain } from "./switchCredit";
import { EVALUATION, decideEvaluation, evaluationGrantedBy, type EvaluationDecision } from "./evaluationCredit";

export interface EvaluationState { started: boolean; expiresAt: string | null }

/** Whether this workspace has started its evaluation, and when the credit expires. */
export async function readEvaluationState(organizationId: string): Promise<EvaluationState> {
  const row = await prisma.addOnPurchase.findFirst({ where: { organizationId, sku: EVALUATION.sku }, select: { expiresAt: true } });
  return { started: !!row, expiresAt: row?.expiresAt?.toISOString() ?? null };
}

/**
 * Starts the workspace's evaluation for the signed-in owner or admin whose verified email is on
 * a company domain. Idempotent per workspace (unique idempotency key) and once per domain.
 */
export async function startEvaluation(input: { organizationId: string; userId: string; now?: Date }): Promise<EvaluationDecision> {
  const now = input.now ?? new Date();
  const user = await prisma.user.findUnique({ where: { id: input.userId }, select: { email: true, emailVerifiedAt: true } });
  const domain = companyDomain(user?.email, !!user?.emailVerifiedAt);
  const dayStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const [here, elsewhere, today] = await Promise.all([
    prisma.addOnPurchase.count({ where: { organizationId: input.organizationId, sku: EVALUATION.sku } }),
    domain ? prisma.addOnPurchase.count({ where: { sku: EVALUATION.sku, purchasedBy: evaluationGrantedBy(domain), NOT: { organizationId: input.organizationId } } }) : Promise.resolve(0),
    prisma.addOnPurchase.count({ where: { sku: EVALUATION.sku, createdAt: { gte: dayStart } } }),
  ]);
  const decision = decideEvaluation({ domain, alreadyStartedHere: here > 0, domainUsedElsewhere: elsewhere > 0, startedToday: today, now });
  if (!decision.start) return decision;
  try {
    await prisma.addOnPurchase.create({
      data: {
        organizationId: input.organizationId, sku: EVALUATION.sku, pricePaidCents: 0, deliveredAICreditsCents: decision.cents, deliveredSeats: 0, deliveredConnectors: 0,
        validFor: "permanent", periodMonth: now.toISOString().slice(0, 7), status: "paid", idempotencyKey: EVALUATION.idempotencyKey,
        purchasedBy: evaluationGrantedBy(domain!), correlationId: `evaluation_${input.organizationId}_${input.userId}`, appliedAt: now, expiresAt: decision.expiresAt,
      },
    });
  } catch (error) {
    // A double click raced this one: the unique idempotency key kept a single grant.
    if (error && typeof error === "object" && "code" in error && error.code === "P2002") return { start: false, reason: "already_started" };
    throw error;
  }
  return decision;
}
