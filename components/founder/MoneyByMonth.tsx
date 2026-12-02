import { SOURCES, SOURCE_TEXT, type MonthlyMoney } from "@/lib/founder/monthlyMoney";

const usd = (cents: number) => new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(cents / 100);
const pct = (n: number) => `${n > 0 ? "+" : ""}${n}%`;

/** Money by calendar month: what came in, refunds, net, and who paid. Read-only. */
export function MoneyByMonth({ data, currentMonth }: { data: { money: MonthlyMoney; testMode: boolean; capped: boolean } | null; currentMonth: string }) {
  return (
    <div className="space-y-5 pb-10">
      <div className="flex flex-wrap items-end gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Money by month</h1>
          <p className="mt-1 max-w-3xl text-sm text-zinc-400">Everything customers paid V19 in each of the last 12 calendar months (UTC), what was refunded, and how many workspaces paid. Read-only.</p>
        </div>
        {data && <a href="/api/founder/money-csv" className="ml-auto rounded-lg border border-white/10 px-3 py-1.5 text-sm text-zinc-100 hover:bg-white/5">Download CSV</a>}
      </div>
      {data === null ? (
        <p role="status" className="rounded-2xl border border-amber-300/20 bg-amber-300/5 p-5 text-sm text-amber-100">Payments could not be read right now. Nothing is shown rather than a guess; reload to try again.</p>
      ) : <Body money={data.money} testMode={data.testMode} capped={data.capped} currentMonth={currentMonth} />}
    </div>
  );
}

function Body({ money: m, testMode, capped, currentMonth }: { money: MonthlyMoney; testMode: boolean; capped: boolean; currentMonth: string }) {
  const max = Math.max(1, ...m.months.map((r) => r.netCents));
  return (
    <>
      {testMode && <p role="note" className="rounded-xl border border-sky-400/20 bg-sky-400/5 px-4 py-2 text-sm text-sky-100">Stripe is in test mode, so these are test payments, not real money.</p>}
      <section aria-labelledby="money-total-heading" className="rounded-2xl border border-white/8 bg-[#0f0f0f] p-5">
        <h2 id="money-total-heading" className="text-base font-medium text-zinc-50">Last 12 months</h2>
        <dl className="mt-3 grid grid-cols-2 gap-4 sm:grid-cols-4">
          <div><dt className="text-xs text-zinc-500">Net</dt><dd className="mt-0.5 text-2xl font-semibold tabular-nums">{usd(m.total.netCents)}</dd></div>
          <div><dt className="text-xs text-zinc-500">Paid in</dt><dd className="mt-0.5 text-2xl font-semibold tabular-nums">{usd(m.total.grossCents)}</dd></div>
          <div><dt className="text-xs text-zinc-500">Refunded</dt><dd className="mt-0.5 text-2xl font-semibold tabular-nums">{usd(m.total.refundedCents)}</dd></div>
          <div><dt className="text-xs text-zinc-500">Last full month vs the one before</dt><dd className="mt-0.5 text-2xl font-semibold tabular-nums">{m.lastFullMonthChangePct === null ? "No data" : pct(m.lastFullMonthChangePct)}</dd></div>
        </dl>
        <div aria-hidden="true" className="mt-5 flex h-28 items-end gap-1.5">
          {m.months.map((r) => (
            <div key={r.month} className="flex flex-1 flex-col items-center gap-1">
              <div className={`w-full rounded-t ${r.month === currentMonth ? "bg-emerald-300/40" : "bg-emerald-300/80"}`} style={{ height: `${Math.max(r.netCents > 0 ? 3 : 0, Math.round((r.netCents / max) * 100))}%` }} />
              <span className="text-[10px] text-zinc-500">{r.label.slice(0, 3)}</span>
            </div>
          ))}
        </div>
      </section>
      <section aria-labelledby="money-table-heading" className="overflow-x-auto rounded-2xl border border-white/8 bg-[#0f0f0f] p-5">
        <h2 id="money-table-heading" className="text-base font-medium text-zinc-50">Each month</h2>
        <table className="mt-3 w-full min-w-[760px] text-left text-sm">
          <thead className="text-xs text-zinc-500"><tr>
            <th className="py-1 font-normal">Month</th>{SOURCES.map((s) => <th key={s} className="py-1 text-right font-normal">{SOURCE_TEXT[s]}</th>)}
            <th className="py-1 text-right font-normal">Refunded</th><th className="py-1 text-right font-normal">Net</th><th className="py-1 text-right font-normal">Paying workspaces</th><th className="py-1 text-right font-normal">First-time payers</th>
          </tr></thead>
          <tbody className="divide-y divide-white/[0.06] tabular-nums">{[...m.months].reverse().map((r) => (
            <tr key={r.month}>
              <td className="py-1.5 text-zinc-200">{r.label}{r.month === currentMonth ? <span className="text-xs text-zinc-500"> (so far)</span> : null}</td>
              {SOURCES.map((s) => <td key={s} className="py-1.5 text-right text-zinc-300">{usd(r.bySource[s])}</td>)}
              <td className={`py-1.5 text-right ${r.refundedCents ? "text-amber-100" : "text-zinc-500"}`}>{usd(r.refundedCents)}</td>
              <td className="py-1.5 text-right font-medium text-zinc-50">{usd(r.netCents)}</td>
              <td className="py-1.5 text-right text-zinc-300">{r.payingWorkspaces}</td>
              <td className="py-1.5 text-right text-zinc-300">{r.firstTimePayers}</td>
            </tr>
          ))}</tbody>
        </table>
        <p className="mt-3 text-xs text-zinc-500">Usage billing is the amount V19 sent to Stripe to invoice; Stripe collects it on the customer&apos;s invoice. Refunds count in the month they happened. Founding supporter payments are not tied to a workspace, so they are not in the workspace counts.{capped ? " More payments exist than this page reads at once; the oldest may be missing." : ""}</p>
      </section>
    </>
  );
}
