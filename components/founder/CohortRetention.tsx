import type { CohortRetention } from "@/lib/founder/cohorts";

const usd = (cents: number) => new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 }).format(cents / 100);
const LABEL = new Intl.DateTimeFormat("en-US", { month: "short", year: "numeric", timeZone: "UTC" });
const label = (m: string) => LABEL.format(new Date(`${m}-01T00:00:00Z`));
const share = (v: number) => `${Math.round(v * 100)}%`;

/** Cell colour from how much is kept: above 100% is growth, below is loss. */
function tone(v: number): string {
  if (v >= 1) return "bg-emerald-400/30 text-emerald-50";
  if (v >= 0.8) return "bg-emerald-400/15 text-zinc-100";
  if (v >= 0.5) return "bg-white/[0.04] text-zinc-100";
  return "bg-rose-400/15 text-rose-100";
}

/** Cohort retention: workspaces grouped by first paid month, money and customers kept. Read-only. */
export function CohortRetentionView({ data }: { data: { cohorts: CohortRetention; testMode: boolean; capped: boolean } | null }) {
  return (
    <div className="space-y-5 pb-10">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Cohort retention</h1>
        <p className="mt-1 max-w-3xl text-sm text-zinc-400">Workspaces grouped by the month they first paid. Each row shows how much of that first month&apos;s money was still coming in later, and how many of those workspaces still paid. Above 100% means customers paid more than when they started. Read-only.</p>
      </div>
      {data === null ? (
        <p role="status" className="rounded-2xl border border-white/10 bg-white/[0.04] p-5 text-sm text-zinc-100">Payments could not be read right now. Nothing is shown rather than a guess; reload to try again.</p>
      ) : <Body c={data.cohorts} testMode={data.testMode} capped={data.capped} />}
    </div>
  );
}

function Body({ c, testMode, capped }: { c: CohortRetention; testMode: boolean; capped: boolean }) {
  const m3 = c.averageMoney[3], m1 = c.averageMoney[1], p1 = c.averagePaying[1];
  return (
    <>
      {testMode && <p role="note" className="flex items-center gap-2 rounded-xl border border-white/10 bg-white/[0.03] px-4 py-2 text-sm text-zinc-200"><span aria-hidden className="h-1.5 w-1.5 shrink-0 rounded-full bg-sky-300" />Stripe is in test mode, so these are test payments, not real money.</p>}
      {capped && <p role="note" className="rounded-xl border border-white/10 bg-white/[0.04] px-4 py-2 text-sm text-zinc-100">Only the first 50,000 payments of a kind were read, so older cohorts may be incomplete.</p>}
      <section aria-labelledby="cohort-summary-heading" className="rounded-2xl border border-white/8 bg-[#0f0f0f] p-5">
        <h2 id="cohort-summary-heading" className="text-base font-medium text-zinc-50">Across every cohort</h2>
        <dl className="mt-3 grid grid-cols-2 gap-4 sm:grid-cols-4">
          <Stat label="Cohorts" value={String(c.cohorts.length)} />
          <Stat label="Money kept after 1 month" value={m1 === null ? "Not yet" : share(m1)} />
          <Stat label="Money kept after 3 months" value={m3 === null ? "Not yet" : share(m3)} />
          <Stat label="Workspaces still paying after 1 month" value={p1 === null ? "Not yet" : share(p1)} />
        </dl>
        <p className="mt-3 text-xs text-zinc-500">Averages count only months that are over, weighted by each cohort&apos;s first month. Money here is collected money (credits and usage), so single months can be lumpy.</p>
      </section>
      {c.cohorts.length === 0 ? (
        <p role="status" className="rounded-2xl border border-white/8 bg-[#0f0f0f] p-5 text-sm text-zinc-400">No workspace has paid in the last 12 months yet, so there are no cohorts to show. The table fills in from the first payment.</p>
      ) : (
        <>
          <Triangle title="Money kept" id="cohort-money" c={c} pick={(r) => r.money} avg={c.averageMoney} extra={(r) => usd(r.startCents)} extraLabel="First month" />
          <Triangle title="Workspaces still paying" id="cohort-paying" c={c} pick={(r) => r.paying} avg={c.averagePaying} extra={(r) => String(r.workspaces)} extraLabel="Workspaces" />
        </>
      )}
    </>
  );
}

function Stat({ label: l, value }: { label: string; value: string }) {
  return <div><dt className="text-xs text-zinc-500">{l}</dt><dd className="mt-0.5 text-2xl font-semibold tabular-nums">{value}</dd></div>;
}

type Row = CohortRetention["cohorts"][number];
function Triangle({ title, id, c, pick, avg, extra, extraLabel }: { title: string; id: string; c: CohortRetention; pick: (r: Row) => Array<number | null>; avg: Array<number | null>; extra: (r: Row) => string; extraLabel: string }) {
  const width = Math.max(...c.cohorts.map((r) => pick(r).filter((v) => v !== null).length));
  const ages = Array.from({ length: width }, (_, k) => k);
  return (
    <section aria-labelledby={`${id}-heading`} className="overflow-x-auto rounded-2xl border border-white/8 bg-[#0f0f0f] p-5">
      <h2 id={`${id}-heading`} className="text-base font-medium text-zinc-50">{title}</h2>
      <table className="mt-3 w-full min-w-[720px] text-sm tabular-nums">
        <thead className="text-xs text-zinc-500"><tr>
          <th scope="col" className="py-1 text-left font-normal">First paid</th>
          <th scope="col" className="py-1 text-right font-normal">{extraLabel}</th>
          {ages.map((k) => <th key={k} scope="col" className="py-1 text-center font-normal">{k === 0 ? "Start" : `+${k}`}</th>)}
        </tr></thead>
        <tbody>
          {c.cohorts.map((r) => {
            const vals = pick(r);
            return (
              <tr key={r.month}>
                <th scope="row" className="py-1 pr-2 text-left font-normal text-zinc-200">{label(r.month)}</th>
                <td className="py-1 pr-2 text-right text-zinc-400">{extra(r)}</td>
                {ages.map((k) => {
                  const v = vals[k];
                  const running = v !== null && k === vals.filter((x) => x !== null).length - 1 && k > 0;
                  return (
                    <td key={k} className="p-0.5 text-center">
                      {v === null ? <span className="text-zinc-700">·</span> : (
                        <span className={`block rounded px-1 py-1 text-xs ${tone(v)} ${running ? "opacity-60" : ""}`} title={running ? "This month is still running" : undefined}>
                          {share(v)}{running ? "*" : ""}
                        </span>
                      )}
                    </td>
                  );
                })}
              </tr>
            );
          })}
          <tr className="border-t border-white/10">
            <th scope="row" className="py-1.5 pr-2 text-left font-medium text-zinc-100">Average</th>
            <td />
            {ages.map((k) => <td key={k} className="py-1.5 text-center text-xs font-medium text-zinc-100">{avg[k] === null ? "–" : share(avg[k]!)}</td>)}
          </tr>
        </tbody>
      </table>
      <p className="mt-2 text-xs text-zinc-500">* The current month is still running, so its number will rise.</p>
    </section>
  );
}
