/**
 * Who started a month's AI spend, on Usage & billing → Usage (owners and admins), with a month
 * picker (this month or the 12 before it) and a CSV download for chargeback. Rules in
 * lib/billing/spendByPerson.ts: settled charges only, pending calls counted apart, calls with no
 * recorded starter shown apart and never shared out. null = couldn't be read, said plainly.
 */
import { spendMoney, type SpendByPerson as Spend, type SpendLine, type SpendMonth } from "@/lib/billing/spendByPerson";

const SHOWN = 8;

function Row({ line }: { line: SpendLine }) {
  const calls = `${line.calls} ${line.calls === 1 ? "call" : "calls"}${line.pendingCalls > 0 ? `, ${line.pendingCalls} still settling` : ""}`;
  return (
    <li className="ub-spend-row" data-kind={line.kind}>
      <span className="ub-spend-who" title={line.label}>{line.label}</span>
      <span className="ub-spend-amount">{spendMoney(line.settledCents)}{line.share !== null ? ` · ${line.share}%` : ""}</span>
      <span className="ub-spend-track" aria-hidden="true"><span className="ub-spend-fill" style={{ width: `${line.share ?? 0}%` }} /></span>
      <span className="ub-spend-meta">{calls}</span>
    </li>
  );
}

/** Month picker (plain GET form, works without scripts) and the chargeback download. */
function MonthBar({ month, choices, canDownload }: { month: SpendMonth; choices: readonly SpendMonth[]; canDownload: boolean }) {
  return (
    <div className="ub-spend-bar">
      <form method="get" action="/control/usage-billing#spend-by-person" className="ub-spend-pick">
        <input type="hidden" name="tab" value="usage" />
        <label htmlFor="spend-month" className="ub-note">Month</label>
        <select id="spend-month" name="spendMonth" defaultValue={month.key} className="ub-spend-select">
          {choices.map((c) => <option key={c.key} value={c.key}>{c.current ? `${c.label} (so far)` : c.label}</option>)}
        </select>
        <button type="submit" className="ub-spend-button">Show</button>
      </form>
      {canDownload && <a className="ub-spend-button" href={`/api/control/spend-by-person?month=${month.key}&format=csv`} download>Download CSV</a>}
    </div>
  );
}

export function SpendByPerson({ spend, month, choices = [], canDownload = false }: { spend: Spend | null; month: SpendMonth; choices?: readonly SpendMonth[]; canDownload?: boolean }) {
  const bar = choices.length > 0 ? <MonthBar month={month} choices={choices} canDownload={canDownload && spend !== null} /> : null;
  if (!spend) {
    return (
      <section className="ub-card mt-6" id="spend-by-person" aria-labelledby="spend-by-person-heading">
        <span className="ub-eyebrow">Who started the spend · {month.label}</span>
        <h2 id="spend-by-person-heading" className="ub-title mt-2">V19 can&apos;t tell who started the AI spend {month.current ? "this month" : `in ${month.label}`} right now</h2>
        <p className="ub-note mt-1">The usage records or the member list couldn&apos;t be read, so nothing is shown rather than a guess. Refresh to try again.</p>
        {bar}
      </section>
    );
  }
  const shown = spend.lines.slice(0, SHOWN);
  const rest = spend.lines.slice(SHOWN);
  return (
    <section className="ub-card mt-6" id="spend-by-person" aria-labelledby="spend-by-person-heading">
      <span className="ub-eyebrow">Who started the spend · {month.label}</span>
      <h2 id="spend-by-person-heading" className="ub-title mt-2">{spend.headline}</h2>
      {spend.sub && <p className="ub-note mt-1">{spend.sub}</p>}
      {bar}
      {shown.length > 0 && <ul className="ub-spend-list">{shown.map((l) => <Row key={l.key} line={l} />)}</ul>}
      {rest.length > 0 && (
        <details className="mt-3 ub-note">
          <summary>Show {rest.length} more</summary>
          <ul className="ub-spend-list">{rest.map((l) => <Row key={l.key} line={l} />)}</ul>
        </details>
      )}
      <p className="ub-note mt-4">Amounts are settled charges in that calendar month (UTC). People are matched against today&apos;s members, so anyone who has since left is grouped as someone who left. V19 has no per-member charge; this shows who started AI work so you can see where the balance goes, and the CSV is there for chargeback.</p>
    </section>
  );
}
