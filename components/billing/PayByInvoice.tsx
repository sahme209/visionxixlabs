"use client";

import { useEffect, useState } from "react";

interface InvoiceView { id: string; amountCents: number; status: string; dueAt: string; paidAt: string | null; createdAt: string; payUrl?: string | null }
type Eligibility = { eligible: true; availableCents: number } | { eligible: false; reason: string };
type Prepay = { eligible: true } | { eligible: false; reason: string };
interface State { eligibility: Eligibility; prepay?: Prepay; invoices: InvoiceView[]; open: boolean; termsVersion: string }

const money = (cents: number) => `$${(cents / 100).toLocaleString("en-US", { maximumFractionDigits: 0 })}`;
const REASON: Record<string, string> = {
  no_company_domain: "Pay by invoice needs the workspace owner's verified email on a company domain.",
  not_enough_paid_months: "Credit before payment, on 30-day terms, opens after you have paid for V19 in 3 different months.",
  too_many_awaiting: "Three invoices are waiting for payment. Pay or cancel one to ask for another.",
  invoice_overdue: "An invoice is past due. Pay it to add more credit by invoice and to resume AI work.",
  limit_reached: "You have reached the $25,000 limit for unpaid invoices. Pay an open invoice to add more.",
};
const ERROR: Record<string, string> = {
  amount_invalid: "Enter whole dollars, at least $500 and within your remaining limit.",
  prepay_amount_invalid: "Enter whole dollars, from $100 to $25,000.",
  po_number_invalid: "Use letters, digits, spaces and - _ . / # in the purchase order number (up to 40).",
  terms_acceptance_required: "Accept the terms to continue.",
  not_eligible: "This workspace can't pay by invoice right now.",
  credit_sales_closed: "Credit sales are not open yet.",
  invoice_unconfirmed: "Stripe didn't confirm the invoice. Try again; you won't be invoiced twice.",
};
const STATUS: Record<string, string> = { open: "Open", paid: "Paid", void: "Voided", uncollectible: "Unpaid", awaiting_payment: "Waiting for payment" };

/** Pay by invoice: add AI credit now and pay a Stripe invoice within 30 days. */
export function PayByInvoice() {
  const [state, setState] = useState<State | null>(null);
  const [dollars, setDollars] = useState("");
  const [accepted, setAccepted] = useState(false);
  const [po, setPo] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const [key, setKey] = useState(() => crypto.randomUUID().replaceAll("-", ""));

  async function load() {
    const res = await fetch("/api/billing/credit-invoices", { cache: "no-store" }).catch(() => null);
    const body = res ? await res.json().catch(() => null) : null;
    if (body?.ok) setState(body.data);
  }
  useEffect(() => { void load(); }, []);
  if (!state) return null;

  const e = state.eligibility;
  // Credit first (net 30) once the workspace has a payment history; otherwise an invoice first, credit when paid.
  const afterPayment = !e.eligible && state.prepay?.eligible === true;

  async function submit() {
    if (!state) return;
    setBusy(true); setMessage(null);
    const res = await fetch("/api/billing/credit-invoices", {
      method: "POST", headers: { "content-type": "application/json", "idempotency-key": key },
      body: JSON.stringify({
        amountCents: Math.round(Number(dollars) * 100), acceptedTermsVersion: state.termsVersion,
        ...(afterPayment ? { kind: "after_payment", poNumber: po.trim() || undefined } : {}),
      }),
    }).catch(() => null);
    const body = res ? await res.json().catch(() => null) : null;
    setBusy(false);
    if (!body?.ok) {
      const code = afterPayment && body?.error === "amount_invalid" ? "prepay_amount_invalid" : body?.error;
      setMessage({ kind: "error", text: ERROR[code] ?? "The invoice could not be created. Try again." });
      return;
    }
    setMessage({ kind: "ok", text: afterPayment
      ? `Stripe has emailed the invoice for ${money(body.data.amountCents)}. The credit is added as soon as it is paid.`
      : `${money(body.data.amountCents)} of credit added. Stripe has emailed the invoice, due ${body.data.dueAt.slice(0, 10)}.` });
    setDollars(""); setPo(""); setAccepted(false); setKey(crypto.randomUUID().replaceAll("-", ""));
    await load();
  }

  return (
    <section className="mt-6 rounded-xl border border-white/8 bg-[#171717] p-6" aria-labelledby="invoice-heading">
      <h2 id="invoice-heading" className="text-[15px] font-semibold">Pay by invoice</h2>
      {afterPayment ? (
        <p className="mt-1 max-w-2xl text-xs leading-5 text-zinc-400">
          Get a Stripe invoice for the amount you choose, with your purchase order number on it, for your finance team to pay by bank transfer or card.
          The credit is added as soon as the invoice is paid. Nothing is owed before then, and nothing pauses if it isn&apos;t paid.
        </p>
      ) : (
        <p className="mt-1 max-w-2xl text-xs leading-5 text-zinc-400">
          Add AI credit now and pay within 30 days, by bank transfer or card, from the invoice Stripe emails you. Up to $25,000 can be unpaid at once.
          If an invoice is past due, AI work pauses until it is paid. Deployments never pause.
        </p>
      )}
      {!e.eligible && !afterPayment && <p className="mt-4 text-xs text-zinc-300">{REASON[state.prepay && !state.prepay.eligible ? state.prepay.reason : e.reason] ?? "Pay by invoice isn't available for this workspace yet."}</p>}
      {afterPayment && <p className="mt-3 text-xs text-zinc-500">{REASON[e.reason] ?? ""}</p>}
      {(e.eligible || afterPayment) && state.open && (
        <div className="mt-5 flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-end">
          <label className="text-xs text-zinc-400" htmlFor="invoice-amount">Amount (USD, {afterPayment ? "$100 to $25,000" : `up to ${money(e.eligible ? e.availableCents : 0)}`})
            <input id="invoice-amount" inputMode="numeric" value={dollars} onChange={(ev) => setDollars(ev.target.value.replace(/[^0-9]/g, ""))} placeholder={afterPayment ? "1000" : "5000"}
              className="mt-1 block w-40 rounded-md border border-white/10 bg-transparent px-3 py-2 text-sm text-zinc-100" />
          </label>
          {afterPayment && (
            <label className="text-xs text-zinc-400" htmlFor="invoice-po">Purchase order number (optional)
              <input id="invoice-po" value={po} maxLength={40} onChange={(ev) => setPo(ev.target.value)} placeholder="PO-2026-0142"
                className="mt-1 block w-48 rounded-md border border-white/10 bg-transparent px-3 py-2 text-sm text-zinc-100" />
            </label>
          )}
          <label className="flex items-center gap-2 text-xs text-zinc-300">
            <input type="checkbox" checked={accepted} onChange={(ev) => setAccepted(ev.target.checked)} className="accent-zinc-200" />
            I accept the <a href="/terms" className="underline underline-offset-4">Terms</a> for my company
          </label>
          <button type="button" disabled={busy || !accepted || !dollars} onClick={() => void submit()}
            className="rounded-md border border-white/15 px-3 py-2 text-xs text-zinc-100 disabled:opacity-50">{busy ? "Creating invoice…" : afterPayment ? "Send me the invoice" : "Add credit and invoice me"}</button>
        </div>
      )}
      {message && <p role={message.kind === "error" ? "alert" : "status"} className={`mt-4 text-xs ${message.kind === "error" ? "text-red-300" : "text-zinc-200"}`}>{message.text}</p>}
      {state.invoices.length > 0 && (
        <ul className="mt-5 divide-y divide-white/6 rounded-xl border border-white/8">
          {state.invoices.map((i) => (
            <li key={i.id} className="flex items-center justify-between gap-3 px-4 py-3 text-xs">
              <span className="tabular-nums text-zinc-200">{money(i.amountCents)}</span>
              <span className="text-zinc-400">{STATUS[i.status] ?? i.status}{i.status === "open" || i.status === "awaiting_payment" ? ` · due ${i.dueAt.slice(0, 10)}` : i.paidAt ? ` · ${i.paidAt.slice(0, 10)}` : ""}</span>
              {i.payUrl && <a href={i.payUrl} target="_blank" rel="noopener noreferrer" className="text-zinc-100 underline underline-offset-2">Pay invoice</a>}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
