import { SOURCES, SOURCE_TEXT, type MonthlyMoney } from "@/lib/founder/monthlyMoney";
import type { RevenueMovement } from "@/lib/founder/revenueMovement";
import type { SaasMetrics } from "@/lib/founder/saasMetrics";
import { BTN_SECONDARY } from "./buttons";
import { KeyMetrics } from "./KeyMetrics";

const usd = (cents: number) => new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(cents / 100);
const pct = (n: number) => `${n > 0 ? "+" : ""}${n}%`;

/** Money by calendar month: what came in, refunds, net, and who paid. Read-only. */
export function MoneyByMonth({ data, currentMonth, children }: { children?: React.ReactNode; data: { money: MonthlyMoney; movement?: RevenueMovement; saas?: SaasMetrics; testMode: boolean; capped: boolean } | null; currentMonth: string }) {
  return (
    <div className="space-y-5 pb-10">
      <div className="flex flex-wrap items-end gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Money by month</h1>
          <p className="mt-1 max-w-3xl text-sm text-zinc-400">The key SaaS numbers, failed payments and what became of them, and everything customers paid V19 in each of the last 12 calendar months (UTC). Read-only.</p>
        </div>
        {data && <a href="/api/founder/money-csv" className={`ml-auto ${BTN_SECONDARY}`}>Download CSV</a>}
      </div>
      {data === null ? (
        <>
          <p role="status" className="rounded-2xl border border-white/10 bg-white/[0.04] p-5 text-sm text-zinc-100">Payments could not be read right now. Nothing is shown rather than a guess; reload to try again.</p>
          {children}
        </>
      ) : <Body money={data.money} movement={data.movement} saas={data.saas} testMode={data.testMode} capped={data.capped} currentMonth={currentMonth}>{children}</Body>}
    </div>
  );
}

function Body({ money: m, movement, saas, testMode, capped, currentMonth, children }: { children?: React.ReactNode; money: MonthlyMoney; movement?: RevenueMovement; saas?: SaasMetrics; testMode: boolean; capped: boolean; currentMonth: string }) {
  const max = Math.max(1, ...m.months.map((r) => r.netCents));
  return (
    <>
      {testMode && <p role="note" className="flex items-center gap-2 rounded-xl border border-white/10 bg-white/[0.03] px-4 py-2 text-sm text-zinc-200"><span aria-hidden className="h-1.5 w-1.5 shrink-0 rounded-full bg-sky-300" />Stripe is in test mode, so these are test payments, not real money.</p>}
      {saas && <KeyMetrics data={saas} />}
      {children}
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
            <div key={r.month} className="flex h-full flex-1 flex-col items-center justify-end gap-1">
              <div className={`w-full rounded-t ${r.month === currentMonth ? "bg-emerald-300/40" : "bg-emerald-300/80"}`} style={{ height: `${Math.max(r.netCents > 0 ? 3 : 0, Math.round((r.netCents / max) * 100))}%` }} />
              <span className="text-[10px] text-zinc-500">{r.label.slice(0, 3)}</span>
            </div>
          ))}
        </div>
      </section>
      {movement && <Movement mv={movement} currentMonth={currentMonth} labels={new Map(m.months.map((r) => [r.month, r.label]))} />}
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
              <td className={`py-1.5 text-right ${r.refundedCents ? "text-zinc-100" : "text-zinc-500"}`}>{usd(r.refundedCents)}</td>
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

const share = (f: number) => `${Math.round(f * 100)}%`;
const PARTS = [
  { key: "newCents", label: "New workspaces", cls: "bg-emerald-300" },
  { key: "reactivatedCents", label: "Came back", cls: "bg-teal-300" },
  { key: "expansionCents", label: "Paid more", cls: "bg-sky-300" },
  { key: "contractionCents", label: "Paid less", cls: "bg-amber-300" },
  { key: "churnedCents", label: "Stopped paying", cls: "bg-rose-300" },
] as const;

/** Where each month's change in money came from, plus retention and concentration. */
function Movement({ mv, currentMonth, labels }: { mv: RevenueMovement; currentMonth: string; labels: Map<string, string> }) {
  const up = Math.max(1, ...mv.months.map((r) => r.newCents + r.reactivatedCents + r.expansionCents));
  const down = Math.max(1, ...mv.months.map((r) => -(r.contractionCents + r.churnedCents)));
  const scale = Math.max(up, down);
  const conc = mv.concentration;
  return (
    <section aria-labelledby="movement-heading" className="rounded-2xl border border-white/8 bg-[#0f0f0f] p-5">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="movement-heading" className="text-base font-medium text-zinc-50">Where the change came from</h2>
        <a href="/founder/cohorts" className={BTN_SECONDARY}>See cohort retention<span aria-hidden>→</span></a>
      </div>
      <div className="mt-2">
        <ul className="flex flex-wrap gap-3 text-[11px] text-zinc-400">{PARTS.map((p) => <li key={p.key} className="flex items-center gap-1.5"><span aria-hidden className={`h-2 w-2 rounded-sm ${p.cls}`} />{p.label}</li>)}</ul>
      </div>
      <dl className="mt-3 grid grid-cols-2 gap-4 sm:grid-cols-3">
        <div><dt className="text-xs text-zinc-500">Kept from a year ago</dt><dd className="mt-0.5 text-2xl font-semibold tabular-nums">{mv.yearOverYearKept === null ? "No data yet" : share(mv.yearOverYearKept)}</dd><dd className="text-[11px] text-zinc-500">Last full month&apos;s money from the workspaces that paid in the same month a year earlier</dd></div>
        <div><dt className="text-xs text-zinc-500">Largest customer&apos;s share</dt><dd className={`mt-0.5 text-2xl font-semibold tabular-nums ${conc && conc.top1 >= 0.3 ? "text-zinc-100" : ""}`}>{conc ? share(conc.top1) : "No data yet"}</dd><dd className="text-[11px] text-zinc-500">{conc && conc.top1 >= 0.3 ? "Over 30%: losing one account would hurt; investors will ask" : "Of the last 12 months' money"}</dd></div>
        <div><dt className="text-xs text-zinc-500">Five largest customers&apos; share</dt><dd className="mt-0.5 text-2xl font-semibold tabular-nums">{conc ? share(conc.top5) : "No data yet"}</dd><dd className="text-[11px] text-zinc-500">{conc ? `Of ${conc.workspaces} paying workspace${conc.workspaces === 1 ? "" : "s"}` : ""}</dd></div>
      </dl>
      <div role="img" aria-label={`Money change by month: ${mv.months.map((r) => `${labels.get(r.month) ?? r.month} ${usd(r.netChangeCents)}`).join(", ")}`} className="mt-5 grid h-40 grid-cols-12 gap-1.5">
        {mv.months.map((r) => (
          <div key={r.month} className="flex flex-col">
            <div className="flex flex-1 flex-col-reverse">{PARTS.slice(0, 3).map((p) => <div key={p.key} className={`${p.cls} ${r.month === currentMonth ? "opacity-50" : ""}`} style={{ height: `${(r[p.key] / scale) * 100}%` }} />)}</div>
            <div className="h-px bg-white/20" />
            <div className="flex flex-1 flex-col">{PARTS.slice(3).map((p) => <div key={p.key} className={`${p.cls} ${r.month === currentMonth ? "opacity-50" : ""}`} style={{ height: `${(-r[p.key] / scale) * 100}%` }} />)}</div>
            <span className="pt-1 text-center text-[10px] text-zinc-500">{(labels.get(r.month) ?? r.month).slice(0, 3)}</span>
          </div>
        ))}
      </div>
      <table className="mt-4 w-full min-w-[640px] text-left text-xs">
        <caption className="sr-only">Money change by month and source of the change</caption>
        <thead className="text-zinc-500"><tr><th scope="col" className="py-1 font-normal">Month</th>{PARTS.map((p) => <th key={p.key} scope="col" className="py-1 text-right font-normal">{p.label}</th>)}<th scope="col" className="py-1 text-right font-normal">Net change</th></tr></thead>
        <tbody className="divide-y divide-white/[0.06] tabular-nums">{[...mv.months].reverse().slice(0, 6).map((r) => (
          <tr key={r.month}>
            <th scope="row" className="py-1.5 font-normal text-zinc-200">{labels.get(r.month) ?? r.month}{r.month === currentMonth ? <span className="text-zinc-500"> (so far)</span> : null}</th>
            {PARTS.map((p) => <td key={p.key} className={`py-1.5 text-right ${r[p.key] === 0 ? "text-zinc-600" : r[p.key] > 0 ? "text-zinc-200" : "text-rose-200"}`}>{usd(r[p.key])}</td>)}
            <td className={`py-1.5 text-right font-medium ${r.netChangeCents < 0 ? "text-rose-200" : "text-zinc-50"}`}>{usd(r.netChangeCents)}</td>
          </tr>
        ))}</tbody>
      </table>
      <p className="mt-3 text-xs text-zinc-500">Compares each workspace&apos;s money with the month before. Credits are bought in lumps, so a workspace that buys every other month shows as stopping and coming back; read the trend over several months.</p>
    </section>
  );
}
