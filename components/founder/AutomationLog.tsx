import { AREA_LABEL, type AutomationArea, type AutomationSummary } from "@/lib/founder/automationLog";

const AREA_TONE: Record<AutomationArea, string> = { billing: "bg-emerald-400/10 text-emerald-200", support: "bg-sky-400/10 text-sky-200", status: "bg-white/[0.04] text-zinc-100", onboarding: "bg-violet-400/10 text-violet-200", marketing: "bg-white/[0.04] text-zinc-100" };
const when = (iso: string) => new Date(iso).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: "UTC" });

/** What V19's automatic jobs did, from their own audit records. Null summary means the records could not be read. */
export function AutomationLog({ summary }: { summary: AutomationSummary | null }) {
  const areas = Object.keys(AREA_LABEL) as AutomationArea[];
  return (
    <div className="space-y-5 pb-10">
      <div><h1 className="text-2xl font-semibold tracking-tight">Done automatically</h1><p className="mt-1 text-sm text-zinc-400">What V19 did on its own in the last 30 days: billing emails, customer support, status page incidents, onboarding reminders and marketing posts. Every line comes from the record the job wrote when it acted.</p></div>
      {summary === null ? <p role="status" className="rounded-2xl border border-white/8 bg-[#0f0f0f] p-5 text-sm text-zinc-300">The records could not be read right now. Nothing is shown rather than an estimate.</p> : <>
        <section aria-labelledby="automation-totals-heading" className="rounded-2xl border border-white/8 bg-[#0f0f0f] p-5">
          <h2 id="automation-totals-heading" className="text-base font-medium text-zinc-50">By area</h2>
          <dl className="mt-3 grid grid-cols-2 gap-3 text-sm sm:grid-cols-5">{areas.map((a) => {
            const c = summary.byArea[a];
            return (
              <div key={a}>
                <dt className="text-xs text-zinc-500">{AREA_LABEL[a]}</dt>
                <dd className="tabular-nums text-zinc-50">{c.last7.toLocaleString("en-US")} this week</dd>
                <dd className="text-[11px] text-zinc-500">{c.last30.toLocaleString("en-US")} in 30 days{c.failed7 ? <span className="text-rose-300"> · {c.failed7} failed this week</span> : null}</dd>
              </div>
            );
          })}</dl>
        </section>
        <section aria-labelledby="automation-recent-heading" className="rounded-2xl border border-white/8 bg-[#0f0f0f] p-5">
          <h2 id="automation-recent-heading" className="text-base font-medium text-zinc-50">Latest</h2>
          <p className="mt-0.5 text-xs text-zinc-500">Newest first, times in UTC. Workspaces are shown by the end of their id; customer messages, names and emails are not shown here.</p>
          {summary.entries.length === 0 ? <p className="mt-3 text-sm text-zinc-400">Nothing recorded in the last 30 days.</p> : (
            <ul className="mt-3 divide-y divide-white/[0.06] text-xs">{summary.entries.map((e, i) => (
              <li key={i} className="flex flex-wrap items-baseline gap-x-3 gap-y-1 py-1.5">
                <span className="w-28 shrink-0 tabular-nums text-zinc-500">{when(e.at)}</span>
                <span className={`rounded px-1.5 py-0.5 text-[10px] ${AREA_TONE[e.area]}`}>{AREA_LABEL[e.area]}</span>
                <span className={e.failed ? "text-rose-300" : "text-zinc-200"}>{e.text}</span>
              </li>
            ))}</ul>
          )}
          {summary.other30 > 0 && <p className="mt-2 text-[11px] text-zinc-500">{summary.other30.toLocaleString("en-US")} other automatic records in 30 days from older jobs are not listed here.</p>}
        </section>
      </>}
    </div>
  );
}
