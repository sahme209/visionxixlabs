/**
 * Executes a refund that V19 Support offered and the workspace owner/admin confirmed.
 * Re-checks the whole policy with fresh records at the moment of confirmation, so a
 * stale or replayed link can never refund more than the policy allows today. Stripe's
 * idempotency key (one per purchase) makes a double click or second use a no-op.
 * The existing charge.refunded webhook then removes the pack's credit from the workspace.
 */
import "server-only";
import { prisma } from "@/lib/db";
import { logAudit } from "@/lib/security/auditLog";
import { autoRefundCapCents, autoRefundsEnabled, decideRefund } from "./policy";
import { supportTokenSecret, verifyRefundConfirmToken, type RefundConfirmClaims } from "./tokens";
import { formatUsd } from "./replies";
import { sendSupportEmail } from "./tools.server";
import { finalizeReply } from "./kernel";

export type RefundExecution =
  | { ok: true; amount: string; already: boolean }
  | { ok: false; error: "invalid_or_expired" | "not_allowed" | "policy_changed" | "refunds_paused" | "payment_unavailable" };

export async function describeRefundToken(token: unknown): Promise<{ amount: string } | null> {
  const secret = supportTokenSecret();
  const claims = secret ? verifyRefundConfirmToken(secret, token) : null;
  return claims ? { amount: formatUsd(claims.amountCents) } : null;
}

export async function executeConfirmedRefund(token: unknown, opts: { sessionUserId?: string | null; requireSession?: boolean } = {}): Promise<RefundExecution> {
  const secret = supportTokenSecret();
  const claims = secret ? verifyRefundConfirmToken(secret, token) : null;
  if (!claims) return { ok: false, error: "invalid_or_expired" };
  if (opts.requireSession && opts.sessionUserId !== claims.userId) return { ok: false, error: "not_allowed" };
  if (!autoRefundsEnabled()) return { ok: false, error: "refunds_paused" };

  const [membership, purchase] = await Promise.all([
    prisma.orgMembership.findUnique({ where: { userId_organizationId: { userId: claims.userId, organizationId: claims.organizationId } }, select: { role: true, acceptedAt: true } }),
    prisma.addOnPurchase.findUnique({ where: { id: claims.purchaseId }, select: { id: true, organizationId: true, sku: true, status: true, pricePaidCents: true, refundedAmountCents: true, createdAt: true, stripePaymentIntentId: true, parentPurchaseId: true, appliedAt: true } }),
  ]);
  if (!purchase || purchase.organizationId !== claims.organizationId) return { ok: false, error: "policy_changed" };
  if (purchase.refundedAmountCents === claims.amountCents && purchase.status === "refunded") return { ok: true, amount: formatUsd(claims.amountCents), already: true };
  const used = await prisma.aIUsageReservation.count({ where: { organizationId: purchase.organizationId, createdAt: { gte: purchase.appliedAt ?? purchase.createdAt } } });
  const decision = decideRefund({
    requesterRole: membership?.acceptedAt ? String(membership.role) : null,
    purchase, usedSincePurchase: used > 0, now: new Date(), capCents: autoRefundCapCents(),
  });
  if (decision.kind === "not_allowed") return { ok: false, error: "not_allowed" };
  if (decision.kind !== "auto_refund" || decision.amountCents !== claims.amountCents) return { ok: false, error: "policy_changed" };

  const refunded = await stripeRefund(decision.paymentIntentId, decision.amountCents, claims);
  await logAudit({ leadId: claims.leadId, action: refunded ? "support_refund_executed" : "support_refund_failed", actor: "system", metadata: { purchaseId: claims.purchaseId, organizationId: claims.organizationId, amountCents: claims.amountCents, confirmedBy: claims.userId } });
  if (!refunded) return { ok: false, error: "payment_unavailable" };

  const amount = formatUsd(claims.amountCents);
  const user = await prisma.user.findUnique({ where: { id: claims.userId }, select: { email: true, name: true } });
  if (user) {
    await sendSupportEmail({ to: user.email, subject: "Your V19 refund is done", text: finalizeReply({ greetingName: user.name, disclose: false, body: `Done: I've refunded ${amount} to the original card. Banks usually show it within 5 to 10 business days, depending on your card issuer. The AI credit from that pack has been removed from the workspace.` }) });
  }
  return { ok: true, amount, already: false };
}

async function stripeRefund(paymentIntentId: string, amountCents: number, claims: RefundConfirmClaims): Promise<boolean> {
  const key = process.env.STRIPE_SECRET_KEY?.trim();
  if (!key) return false;
  try {
    const { default: Stripe } = await import("stripe");
    const stripe = new Stripe(key);
    const refund = await stripe.refunds.create(
      { payment_intent: paymentIntentId, amount: amountCents, reason: "requested_by_customer", metadata: { source: "v19_support", purchaseId: claims.purchaseId, organizationId: claims.organizationId, confirmedBy: claims.userId } },
      { idempotencyKey: `v19-support-refund-${claims.purchaseId}` },
    );
    return refund.status === "succeeded" || refund.status === "pending";
  } catch {
    return false;
  }
}
