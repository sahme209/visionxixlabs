/**
 * Pay by invoice (owner-approved 2026-11-29). Pure policy, no IO.
 *
 * A company that has paid for V19 in at least 3 different months, with the workspace
 * owner's verified email on a company domain, can add AI credit now and pay a Stripe
 * invoice within 30 days. At most $25,000 can be outstanding at once. If an invoice is
 * past due, AI work pauses until it is paid; deployments are never paused.
 */
export const CREDIT_INVOICE = {
  sku: "invoice_credit",
  netDays: 30,
  maxOutstandingCents: 2_500_000,
  minInvoiceCents: 50_000,
  requiredPaidMonths: 3,
  purpose: "axiom_credit_invoice",
} as const;

/**
 * Invoice first, credit when paid. For a company's first purchase (procurement wants an invoice and a
 * purchase order number before paying): V19 sends a Stripe invoice and adds the credit only when it is
 * paid. Nothing is owed before payment and nothing pauses if it is never paid, so it needs no payment
 * history; it does need the owner's verified company email, and at most a few can wait at once.
 */
export const PREPAY_INVOICE = {
  sku: "invoice_prepay_credit",
  netDays: 30,
  minInvoiceCents: 10_000,
  maxInvoiceCents: 2_500_000,
  maxAwaiting: 3,
  /** Stored CreditInvoice status while it waits: never "open", so it is never owed, overdue or a receivable. */
  awaitingStatus: "awaiting_payment",
} as const;

export type CreditInvoiceStatus = "open" | "paid" | "void" | "uncollectible" | "awaiting_payment";

export type PrepayInvoiceEligibility =
  | { eligible: true }
  | { eligible: false; reason: "no_company_domain" | "too_many_awaiting" };

export function prepayInvoiceEligibility(f: { domain: string | null; awaiting: number }): PrepayInvoiceEligibility {
  if (!f.domain) return { eligible: false, reason: "no_company_domain" };
  if (f.awaiting >= PREPAY_INVOICE.maxAwaiting) return { eligible: false, reason: "too_many_awaiting" };
  return { eligible: true };
}

/** Whole dollars from $100 to $25,000. */
export function validPrepayAmount(amountCents: unknown): amountCents is number {
  return typeof amountCents === "number" && Number.isSafeInteger(amountCents) && amountCents % 100 === 0
    && amountCents >= PREPAY_INVOICE.minInvoiceCents && amountCents <= PREPAY_INVOICE.maxInvoiceCents;
}

/** A purchase order number as typed, or null when blank. Letters, digits and - _ . / # and spaces, up to 40. */
export function purchaseOrderNumber(raw: unknown): string | null | "invalid" {
  if (raw === undefined || raw === null) return null;
  if (typeof raw !== "string") return "invalid";
  const value = raw.trim().replace(/\s+/g, " ");
  if (!value) return null;
  return /^[A-Za-z0-9][A-Za-z0-9 _\-./#]{0,39}$/.test(value) ? value : "invalid";
}

export interface CreditInvoiceFacts {
  /** Company domain of the owner's verified email, or null. */
  domain: string | null;
  /** Distinct YYYY-MM months with a paid purchase. */
  paidMonths: number;
  /** Sum of open invoices. */
  outstandingCents: number;
  /** An open invoice is past its due date. */
  overdue: boolean;
}

export type CreditInvoiceEligibility =
  | { eligible: true; availableCents: number }
  | { eligible: false; reason: "no_company_domain" | "not_enough_paid_months" | "invoice_overdue" | "limit_reached" };

export function creditInvoiceEligibility(f: CreditInvoiceFacts): CreditInvoiceEligibility {
  if (!f.domain) return { eligible: false, reason: "no_company_domain" };
  if (f.paidMonths < CREDIT_INVOICE.requiredPaidMonths) return { eligible: false, reason: "not_enough_paid_months" };
  if (f.overdue) return { eligible: false, reason: "invoice_overdue" };
  const availableCents = CREDIT_INVOICE.maxOutstandingCents - Math.max(0, f.outstandingCents);
  if (availableCents < CREDIT_INVOICE.minInvoiceCents) return { eligible: false, reason: "limit_reached" };
  return { eligible: true, availableCents };
}

/** Whole dollars, at least the minimum, within the remaining limit. */
export function validInvoiceAmount(amountCents: unknown, availableCents: number): amountCents is number {
  return typeof amountCents === "number" && Number.isSafeInteger(amountCents) && amountCents % 100 === 0
    && amountCents >= CREDIT_INVOICE.minInvoiceCents && amountCents <= availableCents;
}

export const invoiceDueAt = (issuedAt: Date) => new Date(issuedAt.getTime() + CREDIT_INVOICE.netDays * 86_400_000);

/** Map a signed Stripe invoice event to the status it settles, or null when it is not one we act on. */
export function invoiceEventStatus(type: string | undefined): CreditInvoiceStatus | null {
  if (type === "invoice.paid") return "paid";
  if (type === "invoice.voided") return "void";
  if (type === "invoice.marked_uncollectible") return "uncollectible";
  return null;
}
