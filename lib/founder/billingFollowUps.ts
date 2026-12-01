/**
 * Billing follow-ups (pure): the individual invoices, card failures, trials and cancellations behind
 * the money totals, each with what is already being done about it automatically and a link to it in
 * Stripe. This is a record, not a to-do list: it says plainly when nothing automatic is set up yet.
 * Workspaces are shown by the end of their id; names and emails stay in Stripe.
 */
export type FollowUpKind = "overdue_invoice" | "failed_payment" | "trial_ending" | "cancelling";

export interface BillingFollowUpInput {
  kind: FollowUpKind;
  organizationId: string;
  /** Invoice amount, when the follow-up is an invoice. */
  amountCents?: number;
  /** Due date, trial end or period end; null when Stripe never told V19. */
  at: string | null;
  stripeInvoiceId?: string | null;
  stripeCustomerId?: string | null;
  /** Whether the Stripe records are test-mode ones; falls back to the account's mode. */
  testMode?: boolean;
}

export interface BillingFollowUp extends BillingFollowUpInput { handled: string; automatic: boolean; stripeUrl: string | null; days: number | null }

const ORDER: Record<FollowUpKind, number> = { overdue_invoice: 0, failed_payment: 1, trial_ending: 2, cancelling: 3 };
const DAY = 86_400_000;

export const KIND_LABEL: Record<FollowUpKind, string> = {
  overdue_invoice: "Invoice past due",
  failed_payment: "Card payment failed",
  trial_ending: "Trial ending",
  cancelling: "Set to cancel",
};

/** Where to act in Stripe: the invoice itself when there is one, otherwise the customer. */
export function stripeLink(input: Pick<BillingFollowUpInput, "stripeInvoiceId" | "stripeCustomerId">, testMode: boolean): string | null {
  const base = `https://dashboard.stripe.com${testMode ? "/test" : ""}`;
  const safe = (id: string | null | undefined, prefix: string) => (id && new RegExp(`^${prefix}_[A-Za-z0-9]+$`).test(id) ? id : null);
  const invoice = safe(input.stripeInvoiceId, "in");
  if (invoice) return `${base}/invoices/${invoice}`;
  const customer = safe(input.stripeCustomerId, "cus");
  return customer ? `${base}/customers/${customer}` : null;
}

/** What already happens on its own. Only Stripe's own collection steps are claimed; nothing else is. */
function handling(kind: FollowUpKind): { handled: string; automatic: boolean } {
  switch (kind) {
    case "overdue_invoice": return { handled: "Stripe sent the invoice with its payment link; reminders follow the Stripe account's settings.", automatic: true };
    case "failed_payment": return { handled: "Stripe retries the card automatically.", automatic: true };
    case "trial_ending": return { handled: "No automatic message before the trial ends yet.", automatic: false };
    case "cancelling": return { handled: "No automatic message to a cancelling workspace yet.", automatic: false };
  }
}

/** Most urgent first: overdue invoices (oldest due first), failed cards, then trials and cancellations by date. */
export function billingFollowUps(rows: BillingFollowUpInput[], now: Date, testMode: boolean, limit = 50): BillingFollowUp[] {
  return rows
    .map((r) => {
      const t = r.at ? Date.parse(r.at) : NaN;
      const days = Number.isNaN(t) ? null : r.kind === "overdue_invoice" ? Math.floor((now.getTime() - t) / DAY) : Math.max(0, Math.ceil((t - now.getTime()) / DAY));
      return { ...r, days, ...handling(r.kind), stripeUrl: stripeLink(r, r.testMode ?? testMode) };
    })
    .sort((a, b) => ORDER[a.kind] - ORDER[b.kind] || (a.kind === "overdue_invoice" ? (b.days ?? 0) - (a.days ?? 0) : (a.days ?? Infinity) - (b.days ?? Infinity)))
    .slice(0, limit);
}

/** Plain words for the date column. */
export function describeWhen(f: Pick<BillingFollowUp, "kind" | "days">): string {
  if (f.kind === "failed_payment") return "Stripe is retrying";
  if (f.days === null) return "Date not known";
  if (f.kind === "overdue_invoice") return f.days <= 0 ? "Due today" : `${f.days} day${f.days === 1 ? "" : "s"} overdue`;
  const verb = f.kind === "trial_ending" ? "Ends" : "Cancels";
  return f.days === 0 ? `${verb} today` : `${verb} in ${f.days} day${f.days === 1 ? "" : "s"}`;
}
