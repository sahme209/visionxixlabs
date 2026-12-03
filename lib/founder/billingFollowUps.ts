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
  /** When V19's automatic billing emails went to this workspace for this kind, newest first. */
  noticesSent?: string[];
}

/** The audit record kind V19's automatic billing email writes for each follow-up kind. */
export const NOTICE_KIND: Partial<Record<FollowUpKind, string>> = { trial_ending: "trial_ending", failed_payment: "payment_failed", cancelling: "cancellation_scheduled" };

/** Groups recorded billing-email sends by workspace and kind, newest first. Unreadable rows are skipped. */
export function noticesByWorkspace(rows: ReadonlyArray<{ createdAt: string; metadata: unknown }>): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const r of rows) {
    const m = r.metadata && typeof r.metadata === "object" ? (r.metadata as Record<string, unknown>) : null;
    if (!m || typeof m.organizationId !== "string" || typeof m.kind !== "string") continue;
    const key = `${m.organizationId}:${m.kind}`;
    out.set(key, [...(out.get(key) ?? []), r.createdAt]);
  }
  for (const list of out.values()) list.sort((a, b) => Date.parse(b) - Date.parse(a));
  return out;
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

const shortDate = (iso: string) => new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });

/** What already happens on its own: Stripe's own collection steps and V19's recorded billing emails. Nothing else is claimed. */
function handling(kind: FollowUpKind, sent: string[]): { handled: string; automatic: boolean } {
  const last = sent[0] ? shortDate(sent[0]) : null;
  switch (kind) {
    case "overdue_invoice": return { handled: "Stripe sent the invoice with its payment link; reminders follow the Stripe account's settings.", automatic: true };
    case "failed_payment": return last
      ? { handled: `Stripe retries the card automatically. V19 emailed the workspace owners ${sent.length === 1 ? "once" : `${sent.length} times`}, last on ${last}.`, automatic: true }
      : { handled: "Stripe retries the card automatically. No reminder email from V19 recorded yet.", automatic: true };
    case "trial_ending": return last ? { handled: `V19 emailed the workspace owners on ${last} that the trial is ending.`, automatic: true } : { handled: "No automatic message about the trial ending recorded yet.", automatic: false };
    case "cancelling": return last ? { handled: `V19 emailed the workspace owners on ${last} about the cancellation.`, automatic: true } : { handled: "No automatic message about the cancellation recorded yet.", automatic: false };
  }
}

/** Most urgent first: overdue invoices (oldest due first), failed cards, then trials and cancellations by date. */
export function billingFollowUps(rows: BillingFollowUpInput[], now: Date, testMode: boolean, limit = 50): BillingFollowUp[] {
  return rows
    .map((r) => {
      const t = r.at ? Date.parse(r.at) : NaN;
      const days = Number.isNaN(t) ? null : r.kind === "overdue_invoice" ? Math.floor((now.getTime() - t) / DAY) : Math.max(0, Math.ceil((t - now.getTime()) / DAY));
      return { ...r, days, ...handling(r.kind, r.noticesSent ?? []), stripeUrl: stripeLink(r, r.testMode ?? testMode) };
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
