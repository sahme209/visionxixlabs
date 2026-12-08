import "server-only";

import { prisma } from "@/lib/db";
import { createStripeCreditInvoice } from "./stripeHelper";
import { companyDomain } from "./switchCredit";
import {
  CREDIT_INVOICE, PREPAY_INVOICE, creditInvoiceEligibility, invoiceDueAt, invoiceEventStatus, prepayInvoiceEligibility,
  validInvoiceAmount, validPrepayAmount, type CreditInvoiceEligibility, type PrepayInvoiceEligibility,
} from "./creditInvoiceTerms";

export interface CreditInvoiceView {
  id: string; amountCents: number; status: string; dueAt: string; paidAt: string | null; createdAt: string; payUrl: string | null;
}

/** Only Stripe's own hosted invoice pages are stored or shown as a payment link. */
function safePayUrl(raw: string | null | undefined): string | null {
  if (!raw) return null;
  try { const u = new URL(raw); return u.protocol === "https:" && (u.hostname === "invoice.stripe.com" || u.hostname.endsWith(".stripe.com")) ? u.toString() : null; } catch { return null; }
}

async function ownerDomain(organizationId: string): Promise<string | null> {
  const owner = await prisma.orgMembership.findFirst({ where: { organizationId, role: "owner", acceptedAt: { not: null } }, orderBy: { createdAt: "asc" }, select: { userId: true } });
  const user = owner ? await prisma.user.findUnique({ where: { id: owner.userId }, select: { email: true, emailVerifiedAt: true } }) : null;
  return companyDomain(user?.email, !!user?.emailVerifiedAt);
}

async function paidMonths(organizationId: string): Promise<number> {
  const rows = await prisma.addOnPurchase.findMany({
    where: { organizationId, status: { in: ["paid", "partially_refunded"] }, pricePaidCents: { gt: 0 }, NOT: { sku: CREDIT_INVOICE.sku } },
    select: { periodMonth: true }, distinct: ["periodMonth"],
  });
  return rows.length;
}

/** Eligibility plus this workspace's invoices, for the billing page. */
export async function readCreditInvoiceState(organizationId: string, now = new Date()): Promise<{ eligibility: CreditInvoiceEligibility; prepay: PrepayInvoiceEligibility; invoices: CreditInvoiceView[] }> {
  const [domain, months, invoices, pending] = await Promise.all([
    ownerDomain(organizationId),
    paidMonths(organizationId),
    prisma.creditInvoice.findMany({ where: { organizationId }, orderBy: { createdAt: "desc" }, take: 24 }),
    // Requests still being sent to Stripe count against the limit.
    prisma.addOnPurchase.aggregate({ where: { organizationId, sku: CREDIT_INVOICE.sku, status: "pending", createdAt: { gte: new Date(now.getTime() - 3_600_000) } }, _sum: { pricePaidCents: true } }),
  ]);
  const open = invoices.filter((i) => i.status === "open");
  const outstandingCents = open.reduce((a, i) => a + i.amountCents, 0) + (pending._sum.pricePaidCents ?? 0);
  const overdue = invoices.some((i) => (i.status === "open" && i.dueAt.getTime() < now.getTime()) || i.status === "uncollectible");
  const awaiting = invoices.filter((i) => i.status === PREPAY_INVOICE.awaitingStatus).length;
  return {
    eligibility: creditInvoiceEligibility({ domain, paidMonths: months, outstandingCents, overdue }),
    prepay: prepayInvoiceEligibility({ domain, awaiting }),
    invoices: invoices.map((i) => ({ id: i.id, amountCents: i.amountCents, status: i.status, dueAt: i.dueAt.toISOString(), paidAt: i.paidAt?.toISOString() ?? null, createdAt: i.createdAt.toISOString(), payUrl: i.status === "open" || i.status === "uncollectible" || i.status === PREPAY_INVOICE.awaitingStatus ? safePayUrl(i.hostedInvoiceUrl) : null })),
  };
}

export type IssueCreditInvoiceResult =
  | { ok: true; invoiceId: string; amountCents: number; dueAt: string; hostedInvoiceUrl: string | null }
  | { ok: false; error: "not_eligible" | "amount_invalid" | "invoicing_closed" | "invoice_unconfirmed"; reason?: string };

/**
 * Add AI credit now and bill it on a net-30 invoice. The credit is applied only after
 * Stripe confirms the invoice was created and sent for exactly this amount.
 */
export async function issueCreditInvoice(input: {
  organizationId: string; actorId: string; email: string; companyName: string; amountCents: number; idempotencyKey: string;
}, now = new Date()): Promise<IssueCreditInvoiceResult> {
  const periodMonth = now.toISOString().slice(0, 7);
  // One request per workspace at a time: the limit check and the pending row that counts against
  // it happen under a lock, so two parallel requests can't both pass a check that only one fits.
  const claim = await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`v19:credit_invoice:${input.organizationId}`}, 0))`;
    const state = await readCreditInvoiceState(input.organizationId, now);
    if (!state.eligibility.eligible) return { ok: false as const, error: "not_eligible" as const, reason: state.eligibility.reason };
    if (!validInvoiceAmount(input.amountCents, state.eligibility.availableCents)) return { ok: false as const, error: "amount_invalid" as const };
    const row = await tx.addOnPurchase.upsert({
      where: { organizationId_idempotencyKey: { organizationId: input.organizationId, idempotencyKey: `invoice_${input.idempotencyKey}` } },
      update: {},
      create: {
        organizationId: input.organizationId, sku: CREDIT_INVOICE.sku, pricePaidCents: input.amountCents,
        deliveredAICreditsCents: 0, deliveredSeats: 0, deliveredConnectors: 0, validFor: "permanent", periodMonth,
        status: "pending", idempotencyKey: `invoice_${input.idempotencyKey}`, purchasedBy: input.actorId,
        correlationId: `credit_invoice_${input.organizationId}_${now.getTime().toString(36)}`,
      },
    });
    return { ok: true as const, purchase: row };
  }, { timeout: 15000, maxWait: 10000 });
  if (!claim.ok) return claim.error === "not_eligible" ? { ok: false, error: "not_eligible", reason: claim.reason } : { ok: false, error: "amount_invalid" };
  const purchase = claim.purchase;
  if (purchase.pricePaidCents !== input.amountCents || purchase.sku !== CREDIT_INVOICE.sku) return { ok: false, error: "amount_invalid" };
  const existing = await prisma.creditInvoice.findUnique({ where: { purchaseId: purchase.id } });
  if (existing) return { ok: true, invoiceId: existing.id, amountCents: existing.amountCents, dueAt: existing.dueAt.toISOString(), hostedInvoiceUrl: null };
  const priorCustomer = await prisma.creditInvoice.findFirst({ where: { organizationId: input.organizationId }, orderBy: { createdAt: "desc" }, select: { stripeCustomerId: true } });
  const dispatch = await createStripeCreditInvoice({
    purchaseId: purchase.id, organizationId: input.organizationId, email: input.email, companyName: input.companyName,
    amountCents: input.amountCents, existingCustomerId: priorCustomer?.stripeCustomerId ?? null,
    daysUntilDue: CREDIT_INVOICE.netDays, purpose: CREDIT_INVOICE.purpose,
  });
  if (!dispatch.ok) {
    if (dispatch.outcome === "not_dispatched") {
      await prisma.addOnPurchase.updateMany({ where: { id: purchase.id, status: "pending" }, data: { status: "failed" } });
      return { ok: false, error: "invoicing_closed", reason: dispatch.reason };
    }
    // Unknown outcome: the pending row keeps counting against the limit; retrying with the same key is safe.
    return { ok: false, error: "invoice_unconfirmed" };
  }
  const dueAt = invoiceDueAt(now);
  const invoice = await prisma.$transaction(async (tx) => {
    await tx.addOnPurchase.update({ where: { id: purchase.id }, data: { status: "paid", deliveredAICreditsCents: input.amountCents, appliedAt: now } });
    return tx.creditInvoice.create({
      data: {
        organizationId: input.organizationId, purchaseId: purchase.id, stripeInvoiceId: dispatch.invoiceId, stripeCustomerId: dispatch.customerId,
        amountCents: input.amountCents, status: "open", livemode: dispatch.livemode, dueAt, createdBy: input.actorId,
        hostedInvoiceUrl: safePayUrl(dispatch.hostedInvoiceUrl),
      },
    });
  });
  return { ok: true, invoiceId: invoice.id, amountCents: invoice.amountCents, dueAt: dueAt.toISOString(), hostedInvoiceUrl: dispatch.hostedInvoiceUrl };
}

export type IssuePrepayInvoiceResult =
  | { ok: true; invoiceId: string; amountCents: number; dueAt: string; hostedInvoiceUrl: string | null }
  | { ok: false; error: "not_eligible" | "amount_invalid" | "invoicing_closed" | "invoice_unconfirmed"; reason?: string };

/**
 * Invoice first, credit when paid: send a Stripe invoice (with the buyer's purchase order number)
 * and add nothing until Stripe says it is paid. The purchase stays pending until then.
 */
export async function issuePrepayInvoice(input: {
  organizationId: string; actorId: string; email: string; companyName: string; amountCents: number; idempotencyKey: string; poNumber: string | null;
}, now = new Date()): Promise<IssuePrepayInvoiceResult> {
  if (!validPrepayAmount(input.amountCents)) return { ok: false, error: "amount_invalid" };
  const periodMonth = now.toISOString().slice(0, 7);
  const claim = await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`v19:credit_invoice:${input.organizationId}`}, 0))`;
    const state = await readCreditInvoiceState(input.organizationId, now);
    if (!state.prepay.eligible) return { ok: false as const, reason: state.prepay.reason };
    const row = await tx.addOnPurchase.upsert({
      where: { organizationId_idempotencyKey: { organizationId: input.organizationId, idempotencyKey: `prepay_invoice_${input.idempotencyKey}` } },
      update: {},
      create: {
        organizationId: input.organizationId, sku: PREPAY_INVOICE.sku, pricePaidCents: input.amountCents,
        deliveredAICreditsCents: 0, deliveredSeats: 0, deliveredConnectors: 0, validFor: "permanent", periodMonth,
        status: "pending", idempotencyKey: `prepay_invoice_${input.idempotencyKey}`, purchasedBy: input.actorId,
        correlationId: `prepay_invoice_${input.organizationId}_${now.getTime().toString(36)}`,
      },
    });
    return { ok: true as const, purchase: row };
  }, { timeout: 15000, maxWait: 10000 });
  if (!claim.ok) return { ok: false, error: "not_eligible", reason: claim.reason };
  const purchase = claim.purchase;
  if (purchase.pricePaidCents !== input.amountCents || purchase.sku !== PREPAY_INVOICE.sku) return { ok: false, error: "amount_invalid" };
  const existing = await prisma.creditInvoice.findUnique({ where: { purchaseId: purchase.id } });
  if (existing) return { ok: true, invoiceId: existing.id, amountCents: existing.amountCents, dueAt: existing.dueAt.toISOString(), hostedInvoiceUrl: safePayUrl(existing.hostedInvoiceUrl) };
  const priorCustomer = await prisma.creditInvoice.findFirst({ where: { organizationId: input.organizationId }, orderBy: { createdAt: "desc" }, select: { stripeCustomerId: true } });
  const dispatch = await createStripeCreditInvoice({
    purchaseId: purchase.id, organizationId: input.organizationId, email: input.email, companyName: input.companyName,
    amountCents: input.amountCents, existingCustomerId: priorCustomer?.stripeCustomerId ?? null,
    daysUntilDue: PREPAY_INVOICE.netDays, purpose: CREDIT_INVOICE.purpose, poNumber: input.poNumber,
    description: "V19 AI credit. The credit is added to your workspace when this invoice is paid.",
  });
  if (!dispatch.ok) {
    if (dispatch.outcome === "not_dispatched") {
      await prisma.addOnPurchase.updateMany({ where: { id: purchase.id, status: "pending" }, data: { status: "failed" } });
      return { ok: false, error: "invoicing_closed", reason: dispatch.reason };
    }
    return { ok: false, error: "invoice_unconfirmed" };
  }
  const dueAt = new Date(now.getTime() + PREPAY_INVOICE.netDays * 86_400_000);
  const invoice = await prisma.creditInvoice.create({
    data: {
      organizationId: input.organizationId, purchaseId: purchase.id, stripeInvoiceId: dispatch.invoiceId, stripeCustomerId: dispatch.customerId,
      amountCents: input.amountCents, status: PREPAY_INVOICE.awaitingStatus, livemode: dispatch.livemode, dueAt, createdBy: input.actorId,
      hostedInvoiceUrl: safePayUrl(dispatch.hostedInvoiceUrl),
    },
  });
  return { ok: true, invoiceId: invoice.id, amountCents: invoice.amountCents, dueAt: dueAt.toISOString(), hostedInvoiceUrl: safePayUrl(dispatch.hostedInvoiceUrl) };
}

/**
 * Apply a signed Stripe invoice event. Paid: mark paid (and restore credit if it had been
 * removed as uncollectible). Voided or uncollectible: remove the credit. Idempotent.
 */
export async function applyCreditInvoiceEvent(
  event: { type?: string; livemode?: boolean },
  obj: { id?: string; metadata?: Record<string, string> | null },
  now = new Date(),
): Promise<"applied" | "unchanged" | "invalid"> {
  const status = invoiceEventStatus(event.type);
  if (!status || !obj.id) return "invalid";
  const invoice = await prisma.creditInvoice.findUnique({ where: { stripeInvoiceId: obj.id } });
  if (!invoice || invoice.livemode !== event.livemode || obj.metadata?.organizationId !== invoice.organizationId
    || obj.metadata?.addOnPurchaseId !== invoice.purchaseId) return "invalid";
  const linked = await prisma.addOnPurchase.findUnique({ where: { id: invoice.purchaseId }, select: { sku: true } });
  if (linked?.sku === PREPAY_INVOICE.sku) return applyPrepayInvoiceEvent(invoice, status, now);
  if (invoice.status === status || invoice.status === "void") return "unchanged";
  await prisma.$transaction(async (tx) => {
    await tx.creditInvoice.update({ where: { id: invoice.id }, data: { status, ...(status === "paid" ? { paidAt: now } : {}) } });
    const purchase = await tx.addOnPurchase.findUniqueOrThrow({ where: { id: invoice.purchaseId } });
    if (status === "paid") {
      await tx.addOnPurchase.update({ where: { id: purchase.id }, data: { status: "paid", reversedAICreditsCents: 0, refundedAt: null } });
    } else {
      await tx.addOnPurchase.update({ where: { id: purchase.id }, data: { status: "refunded", reversedAICreditsCents: purchase.deliveredAICreditsCents, refundedAt: now } });
    }
  });
  return "applied";
}

/**
 * Invoice first: paid adds the credit once; voided or uncollectible closes it with nothing added.
 * Stripe can still collect an uncollectible invoice, so a later payment reopens it and adds the credit.
 */
async function applyPrepayInvoiceEvent(
  invoice: { id: string; purchaseId: string; amountCents: number; status: string },
  status: string,
  now: Date,
): Promise<"applied" | "unchanged"> {
  const paid = status === "paid";
  const from = paid ? [PREPAY_INVOICE.awaitingStatus, "void"] : [PREPAY_INVOICE.awaitingStatus];
  if (!from.includes(invoice.status)) return "unchanged";
  let changed = false;
  await prisma.$transaction(async (tx) => {
    const moved = await tx.creditInvoice.updateMany({ where: { id: invoice.id, status: { in: from } }, data: paid ? { status: "paid", paidAt: now } : { status: "void" } });
    if (moved.count !== 1) return;
    changed = true;
    await tx.addOnPurchase.updateMany({
      where: { id: invoice.purchaseId, sku: PREPAY_INVOICE.sku, status: paid ? { in: ["pending", "failed"] } : "pending" },
      data: paid ? { status: "paid", deliveredAICreditsCents: invoice.amountCents, appliedAt: now } : { status: "failed" },
    });
  });
  return changed ? "applied" : "unchanged";
}
