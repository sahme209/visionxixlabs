/**
 * Who started this month's AI spend, on Usage & billing → Usage (owners and admins). Rules in
 * lib/billing/spendByPerson.ts: settled charges only, pending calls counted apart, calls with no
 * recorded starter shown apart and never shared out. null = couldn't be read, said plainly.
 */
import { spendMoney, type SpendByPerson as Spend, type SpendLine } from "@/lib/billing/spendByPerson";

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

export function SpendByPerson({ spend, month }: { spend: Spend | null; month: string }) {
  if (!spend) {
    return (
      <section className="ub-card mt-6" id="spend-by-person" aria-labelledby="spend-by-person-heading">
        <span className="ub-eyebrow">Who started the spend · {month}</span>
        <h2 id="spend-by-person-heading" className="ub-title mt-2">V19 can&apos;t tell who started this month&apos;s AI spend right now</h2>
        <p className="ub-note mt-1">The usage records or the member list couldn&apos;t be read, so nothing is shown rather than a guess. Refresh to try again.</p>
      </section>
    );
  }
  const shown = spend.lines.slice(0, SHOWN);
  const rest = spend.lines.slice(SHOWN);
  return (
    <section className="ub-card mt-6" id="spend-by-person" aria-labelledby="spend-by-person-heading">
      <span className="ub-eyebrow">Who started the spend · {month}</span>
      <h2 id="spend-by-person-heading" className="ub-title mt-2">{spend.headline}</h2>
      {spend.sub && <p className="ub-note mt-1">{spend.sub}</p>}
      {shown.length > 0 && <ul className="ub-spend-list">{shown.map((l) => <Row key={l.key} line={l} />)}</ul>}
      {rest.length > 0 && (
        <details className="mt-3 ub-note">
          <summary>Show {rest.length} more</summary>
          <ul className="ub-spend-list">{rest.map((l) => <Row key={l.key} line={l} />)}</ul>
        </details>
      )}
      <p className="ub-note mt-4">Amounts are settled charges in this calendar month (UTC). V19 has no per-member charge; this shows who started AI work so you can see where the balance goes.</p>
    </section>
  );
}
