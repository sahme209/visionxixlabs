/**
 * The month's receipt on Usage & billing: every dollar charged this month, one line each, linked
 * to where it came from. Pure and safe in the browser.
 *
 * Two kinds of money are kept apart and never added together: what was paid by card (credit
 * packs and paid add-ons, net of refunds) and what was taken from the prepaid balance (AI usage
 * and production services). Credit added on invoice is listed but is not "paid" until the
 * invoice is. A source that could not be read is `null` and its total is withheld, never zero.
 */
import { moneyText } from "./requestReceipt";
import { csvCell } from "./spendByPerson";

export interface ReceiptPurchase {
  id: string;
  /** Display name of what was bought. */
  name: string;
  status: string;
  pricePaidCents: number;
  refundedAmountCents: number | null;
  createdAt: Date;
  onInvoice: boolean;
  /** The payment was confirmed and its credit applied. Unconfirmed rows are never counted as paid. */
  confirmed: boolean;
}

export interface MonthReceiptInput {
  /** This month's purchases, or null when they could not be read. */
  purchases: readonly ReceiptPurchase[] | null;
  /** Settled AI usage this month, or null when unread. */
  aiSettledCents: number | null;
  /** Production services charged this month; undefined when they don't apply, null when unread. */
  servicesChargedCents: number | null | undefined;
}

export interface ReceiptLine {
  key: string;
  label: string;
  detail: string;
  amount: string;
  /** Where the line comes from. */
  href: string;
  /** The amount in cents for the download; null when it couldn't be read or confirmed. */
  cents: number | null;
  /** Card payment, credit added on invoice (not paid yet), or taken from the balance. */
  kind: "card" | "invoice" | "balance";
}

export interface MonthReceipt {
  /** False when this month's purchases could not be read at all. */
  cardRead: boolean;
  card: ReceiptLine[];
  /** Net paid by card this month; null when purchases are unread or one payment can't be confirmed. */
  cardCents: number | null;
  /** Added on invoice this month, to be paid when the invoice is. */
  invoicedCents: number;
  balance: ReceiptLine[];
  /** Taken from the balance this month; null when any part is unread. */
  balanceCents: number | null;
}

/** Statuses where money actually moved by card. Pending, failed and expired checkouts charged nothing. */
const CHARGED = new Set(["paid", "partially_refunded", "refunded"]);
const DAY = (d: Date) => `${d.getUTCDate()} ${["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][d.getUTCMonth()]}`;

export function buildMonthReceipt(input: MonthReceiptInput): MonthReceipt {
  const card: ReceiptLine[] = [];
  let cardCents: number | null = input.purchases ? 0 : null;
  let invoicedCents = 0;
  for (const p of input.purchases ?? []) {
    const refunded = Math.max(0, p.refundedAmountCents ?? 0);
    if (p.onInvoice) {
      if (p.status === "refunded") continue;
      invoicedCents += p.pricePaidCents;
      card.push({ key: p.id, label: p.name, detail: `${DAY(p.createdAt)} · on invoice, paid when the invoice is`, amount: moneyText(p.pricePaidCents), href: `#tx-${p.id}`, cents: p.pricePaidCents, kind: "invoice" });
      continue;
    }
    if (!CHARGED.has(p.status)) continue;
    if (!p.confirmed) {
      cardCents = null;
      card.push({ key: p.id, label: p.name, detail: `${DAY(p.createdAt)} · payment confirmation unavailable`, amount: "Unavailable", href: `#tx-${p.id}`, cents: null, kind: "card" });
      continue;
    }
    const net = Math.max(0, p.pricePaidCents - refunded);
    if (cardCents !== null) cardCents += net;
    card.push({
      key: p.id, label: p.name,
      detail: `${DAY(p.createdAt)} · ${refunded > 0 ? (net === 0 ? `paid ${moneyText(p.pricePaidCents)}, refunded in full` : `paid ${moneyText(p.pricePaidCents)}, ${moneyText(refunded)} refunded`) : "paid by card"}`,
      amount: moneyText(net), href: `#tx-${p.id}`, cents: net, kind: "card",
    });
  }

  const balance: ReceiptLine[] = [];
  balance.push(input.aiSettledCents === null
    ? { key: "ai", label: "AI usage", detail: "Usage records couldn't be read", amount: "Unavailable", href: "?tab=usage", cents: null, kind: "balance" }
    : { key: "ai", label: "AI usage", detail: "Settled requests, at provider cost", amount: moneyText(input.aiSettledCents), href: "?tab=usage", cents: input.aiSettledCents, kind: "balance" });
  if (input.servicesChargedCents === null) balance.push({ key: "services", label: "Production services", detail: "The service count couldn't be read", amount: "Unavailable", href: "#services-heading", cents: null, kind: "balance" });
  else if (input.servicesChargedCents && input.servicesChargedCents > 0) balance.push({ key: "services", label: "Production services", detail: "Above your free services", amount: moneyText(input.servicesChargedCents), href: "#services-heading", cents: input.servicesChargedCents, kind: "balance" });
  const balanceCents = input.aiSettledCents === null || input.servicesChargedCents === null ? null : input.aiSettledCents + (input.servicesChargedCents ?? 0);

  return { cardRead: input.purchases !== null, card, cardCents, invoicedCents, balance, balanceCents };
}

const usd = (cents: number | null) => cents === null ? "" : (cents / 100).toFixed(2);

/**
 * The receipt as a file for the books: one row per line, then the two totals, never added
 * together. An amount that couldn't be read or confirmed is an empty cell with "unavailable" in
 * the note, never 0. Credit added on invoice has its own kind so nobody books it as paid.
 */
export function receiptCsv(receipt: MonthReceipt, monthKey: string): string {
  const head = ["month", "kind", "item", "note", "amount_cents", "amount_usd"];
  const row = (kind: string, l: ReceiptLine) => [monthKey, kind, l.label, l.cents === null ? `unavailable: ${l.detail}` : l.detail, l.cents === null ? "" : String(l.cents), usd(l.cents)];
  const rows = [
    ...receipt.card.map((l) => row(l.kind === "invoice" ? "added_on_invoice" : "paid_by_card", l)),
    ...receipt.balance.map((l) => row("taken_from_balance", l)),
    [monthKey, "total_paid_by_card", "Total paid by card", !receipt.cardRead ? "unavailable: payments couldn't be read" : receipt.cardCents === null ? "unavailable: one payment couldn't be confirmed" : "after refunds", receipt.cardCents === null ? "" : String(receipt.cardCents), usd(receipt.cardCents)],
    ...(receipt.invoicedCents > 0 ? [[monthKey, "total_added_on_invoice", "Total added on invoice", "paid when the invoice is", String(receipt.invoicedCents), usd(receipt.invoicedCents)]] : []),
    [monthKey, "total_taken_from_balance", "Total taken from your balance", receipt.balanceCents === null ? "unavailable: a source couldn't be read" : "already paid for by the balance", receipt.balanceCents === null ? "" : String(receipt.balanceCents), usd(receipt.balanceCents)],
  ];
  return [head, ...rows].map((r) => r.map(csvCell).join(",")).join("\r\n") + "\r\n";
}
