import Link from "next/link";
import type { MonthReceipt, ReceiptLine } from "@/lib/billing/monthReceipt";
import { moneyText } from "@/lib/billing/requestReceipt";
import type { ReactNode } from "react";
import type { SpendMonth } from "@/lib/billing/spendByPerson";
import { balanceParts, statementMoney, type MonthStatement } from "@/lib/billing/monthStatement";

export interface BalanceFigures { totalCents: number; usedCents: number; heldCents: number; leftCents: number; includedCents: number; topUpCents: number }

/**
 * The first thing on Usage & billing: what is left to spend, how long it lasts at the recent pace,
 * and one bar that splits the month's balance into used, held and left. `figures` is null when the
 * allowance could not be read; the card then says so and draws nothing.
 */
export function BalanceCard({ label, period, figures, runway, children }: {
  label: string; period: string; figures: BalanceFigures | null;
  runway?: { tone: "green" | "amber"; text: string; action?: ReactNode } | null;
  children?: ReactNode;
}) {
  const parts = figures ? balanceParts(figures) : null;
  return (
    <section className="ub-card ub-balance" aria-labelledby="allowance-heading">
      <div className="ub-balance-top"><h2 id="allowance-heading" className="ub-eyebrow">AI balance · {period}</h2></div>
      <dl>
        <div>
          <dt>{label}</dt>
          <dd className="ub-figure" data-empty={figures ? undefined : ""}>{figures ? statementMoney(figures.leftCents) : "Unavailable"}</dd>
        </div>
      </dl>
      {figures && runway ? <p className="ub-runway"><span className="ub-dot" data-tone={runway.tone} aria-hidden="true" />{runway.text}{runway.action ? <> {runway.action}</> : null}</p> : null}
      {figures && parts ? <>
        <div className="ub-bar" role="img" aria-label={`${statementMoney(figures.usedCents)} used, ${statementMoney(figures.heldCents)} held and ${statementMoney(figures.leftCents)} left of ${statementMoney(figures.totalCents)}`}>
          {parts.usedPct > 0 ? <span data-part="used" style={{ flexGrow: parts.usedPct }} /> : null}
          {parts.heldPct > 0 ? <span data-part="held" style={{ flexGrow: parts.heldPct }} /> : null}
          <span data-part="left" style={{ flexGrow: Math.max(parts.leftPct, 0.5) }} />
        </div>
        <div className="ub-key">
          <div><span><i data-part="used" aria-hidden="true" />Used this month</span><b>{statementMoney(figures.usedCents)}</b></div>
          <div><span><i data-part="held" aria-hidden="true" />Held for running requests</span><b>{statementMoney(figures.heldCents)}</b></div>
          <div><span><i data-part="left" aria-hidden="true" />Left</span><b>{statementMoney(figures.leftCents)}</b></div>
          <div className="ub-key-made"><span>This month&apos;s balance</span><b>{statementMoney(figures.totalCents)}</b><span>{statementMoney(figures.includedCents)} included{figures.topUpCents > 0 ? ` · ${statementMoney(figures.topUpCents)} paid top-ups` : ""}</span></div>
        </div>
      </> : null}
      {children ? <div className="ub-balance-foot">{children}</div> : null}
    </section>
  );
}

/** This month as a running statement: each thing that could cost money, what was free, and the total. */
export function StatementCard({ statement, range }: { statement: MonthStatement; range: string }) {
  return (
    <section className="ub-card ub-statement" aria-labelledby="statement-heading">
      <header><h2 id="statement-heading" className="ub-title">This month so far</h2><span className="ub-note">{range}</span></header>
      <ul className="ub-lines">
        {statement.lines.map((line) => {
          const text = <><p className="ub-line-label">{line.tone ? <span className="ub-dot" data-tone={line.tone} aria-hidden="true" /> : null}{line.label}</p><p className="ub-note">{line.detail}</p></>;
          return (
            <li key={line.key}>
              {line.href ? <Link href={line.href} scroll={!line.href.startsWith("?")}>{text}</Link> : <div>{text}</div>}
              <span className="ub-line-amount">{line.amount}</span>
            </li>
          );
        })}
      </ul>
      {statement.freeCents > 0 ? <p className="ub-free"><span><span className="ub-dot" data-tone="green" aria-hidden="true" />Free this month: production services at list price, not charged</span><span className="ub-line-amount">{statementMoney(statement.freeCents)}</span></p> : null}
      {statement.preview ? <p className="ub-preview" data-statement-preview><span><strong>{statement.preview.label}</strong> {statement.preview.detail}</span><span className="ub-line-amount">{statementMoney(statement.preview.cents)} a month</span></p> : null}
      <p className="ub-total"><span>Taken from your balance this month</span><b>{statement.totalCents === null ? "Unavailable" : statementMoney(statement.totalCents)}</b></p>
    </section>
  );
}

/** One included thing with how much of it is used. Without `pct` it is a plain figure. */
export function MeterCard({ id, title, value, unit, pct, meterLabel, aside, children }: { id: string; title: string; value: ReactNode; unit?: string; pct?: number | null; meterLabel?: string; aside?: ReactNode; children?: ReactNode }) {
  return (
    <section className="ub-card" aria-labelledby={id}>
      <div className="ub-meter-head"><h2 id={id}>{title}</h2>{aside}</div>
      <p className="ub-meter-value">{value}{unit ? <small>{unit}</small> : null}</p>
      {typeof pct === "number" ? <div className="ub-meter" role="img" aria-label={meterLabel}><i style={{ width: `${Math.min(100, Math.max(0, pct))}%` }} /></div> : null}
      {children}
    </section>
  );
}

function ReceiptRow({ line }: { line: ReceiptLine }) {
  return (
    <li>
      {line.href.startsWith("?") ? <Link href={line.href} scroll={false}><p className="ub-line-label">{line.label}</p><p className="ub-note">{line.detail}</p></Link> : <a href={line.href}><p className="ub-line-label">{line.label}</p><p className="ub-note">{line.detail}</p></a>}
      <span className="ub-line-amount">{line.amount}</span>
    </li>
  );
}

/**
 * Every dollar charged in a month, one line each, linked to where it came from. The month is this
 * one or one of the 12 before it (plain GET form, works without scripts); owners and admins can
 * download the month as CSV for the books.
 */
export function ReceiptCard({ receipt, month, choices = [], canDownload = false }: { receipt: MonthReceipt; month: SpendMonth; choices?: readonly SpendMonth[]; canDownload?: boolean }) {
  const when = month.current ? "this month" : `in ${month.label}`;
  return (
    <section className="ub-card ub-statement ub-receipt" id="receipt" aria-labelledby="receipt-heading">
      <header><h2 id="receipt-heading" className="ub-title">{month.label} receipt</h2><span className="ub-note">Every charge {when}, with where it came from</span></header>
      {choices.length > 0 ? (
        <div className="ub-spend-bar ub-receipt-bar">
          <form method="get" action="/control/usage-billing#receipt" className="ub-spend-pick">
            <label htmlFor="receipt-month" className="ub-note">Month</label>
            <select id="receipt-month" name="receiptMonth" defaultValue={month.key} className="ub-spend-select">
              {choices.map((c) => <option key={c.key} value={c.key}>{c.current ? `${c.label} (so far)` : c.label}</option>)}
            </select>
            <button type="submit" className="ub-spend-button">Show</button>
          </form>
          {canDownload ? <a className="ub-spend-button" href={`/api/control/month-receipt?month=${month.key}&format=csv`} download>Download CSV</a> : null}
        </div>
      ) : null}
      <h3 className="ub-receipt-group">Paid by card</h3>
      {!receipt.cardRead ? <p className="ub-note ub-receipt-empty">Payments couldn&apos;t be read.</p> : receipt.card.length === 0 ? <p className="ub-note ub-receipt-empty">Nothing paid by card {when}.</p> : <ul className="ub-lines">{receipt.card.map((line) => <ReceiptRow key={line.key} line={line} />)}</ul>}
      <h3 className="ub-receipt-group">Taken from your balance</h3>
      <ul className="ub-lines">{receipt.balance.map((line) => <ReceiptRow key={line.key} line={line} />)}</ul>
      <p className="ub-total ub-total-card"><span>Paid by card{receipt.invoicedCents > 0 ? ` · ${moneyText(receipt.invoicedCents)} more on invoice` : ""}</span><b>{receipt.cardCents === null ? "Unavailable" : moneyText(receipt.cardCents)}</b></p>
      <p className="ub-total ub-total-quiet"><span>Taken from your balance</span><b>{receipt.balanceCents === null ? "Unavailable" : moneyText(receipt.balanceCents)}</b></p>
    </section>
  );
}
