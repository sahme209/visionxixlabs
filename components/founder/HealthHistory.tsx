import Link from "next/link";
import { workspaceLabel } from "@/lib/founder/business";
import type { HealthBand } from "@/lib/founder/operations";
import { STUCK_DAYS, type HealthHistory } from "@/lib/founder/healthHistory";

const link = "underline decoration-white/20 underline-offset-4 hover:decoration-white/60";
/** Stack order, bottom to top: at risk sits on the baseline so it reads first. */
const ORDER: HealthBand[] = ["at_risk", "watch", "new", "healthy"];
const FILL: Record<HealthBand, string> = { at_risk: "bg-rose-300/70", watch: "bg-zinc-400/50", new: "bg-sky-300/50", healthy: "bg-emerald-300/50" };
const LABEL: Record<HealthBand, string> = { at_risk: "At risk", watch: "Watch", new: "New", healthy: "Healthy" };
const fmtDay = (day: string) => new Date(`${day}T00:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });

function Names({ title, ids, count, empty }: { title: string; ids: string[]; count: number; empty: string }) {
  return (
    <div>
      <h3 className="text-xs font-medium text-zinc-400">{title} ({count})</h3>
      {count === 0 ? <p className="mt-1 text-xs text-zinc-500">{empty}</p> : (
        <ul className="mt-1 space-y-1 text-sm">
          {ids.map((id) => <li key={id}><Link href={`/founder/workspaces/${id}`} className={`text-zinc-100 ${link}`}>{workspaceLabel(id)}</Link></li>)}
          {count > ids.length ? <li className="text-xs text-zinc-500">and {count - ids.length} more</li> : null}
        </ul>
      )}
    </div>
  );
}

/** Paying-customer health over the last 30 days, from the daily health watch snapshots. */
export function HealthHistoryView({ data }: { data: HealthHistory | null }) {
  return (
    <section aria-labelledby="health-history-heading" className="space-y-3 rounded-2xl border border-white/10 bg-white/[0.03] p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="health-history-heading" className="text-base font-medium">Paying customer health, last 30 days</h2>
        {data?.latest ? <Link href="/founder/workspaces?filter=at_risk" className={`text-xs text-zinc-300 ${link}`}>See who is at risk</Link> : null}
      </div>
      {data === null ? <p role="status" className="text-sm text-zinc-300">Not read. The health snapshots could not be read right now; nothing here means zero.</p> : (
        <>
          <p className="text-sm text-zinc-200">{data.headline}</p>
          {data.latest ? (
            <>
              <HealthBars data={data} />
              <ul className="flex flex-wrap gap-3 text-xs text-zinc-400" aria-label="Key">
                {ORDER.map((b) => <li key={b} className="flex items-center gap-1.5"><span aria-hidden className={`inline-block h-2 w-2 rounded-sm ${FILL[b]}`} />{LABEL[b]} {data.latest!.counts[b]}</li>)}
                <li className="flex items-center gap-1.5"><span aria-hidden className="inline-block h-2 w-2 rounded-sm border border-dashed border-white/20" />No snapshot that day</li>
              </ul>
            </>
          ) : null}
          {data.week ? (
            <div className="grid gap-4 sm:grid-cols-3">
              <Names title="Slipped to at risk" ids={data.week.slipped} count={data.week.slippedCount} empty="Nobody slipped." />
              <Names title="Came back" ids={data.week.cameBack} count={data.week.cameBackCount} empty="Nobody came back." />
              <Names title={`At risk ${STUCK_DAYS}+ days`} ids={data.week.stuck} count={data.week.stuckCount} empty={`Nobody has stayed at risk ${STUCK_DAYS} days.`} />
            </div>
          ) : null}
          {data.week ? <p className="text-xs text-zinc-500">Changes compare the latest daily snapshot with the one nearest a week before it ({new Date(data.week.since).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" })}). Bands come from the same health score as the list below. Customers are never contacted by the health watch.</p> : null}
        </>
      )}
    </section>
  );
}

function HealthBars({ data }: { data: HealthHistory }) {
  const max = Math.max(1, ...data.days.map((d) => (d.counts ? ORDER.reduce((s, b) => s + d.counts![b], 0) : 0)));
  return (
    <div>
      <ol className="flex h-24 items-end gap-0.5" aria-label="Paying customers by health band, one bar per day">
        {data.days.map((d) => {
          if (!d.counts) return <li key={d.day} className="h-full flex-1 rounded-sm border border-dashed border-white/10" aria-label={`${fmtDay(d.day)}: no snapshot`} />;
          const c = d.counts;
          const total = ORDER.reduce((s, b) => s + c[b], 0);
          return (
            <li key={d.day} className="flex h-full flex-1 flex-col-reverse" aria-label={`${fmtDay(d.day)}: ${ORDER.map((b) => `${c[b]} ${LABEL[b].toLowerCase()}`).join(", ")}`} title={`${fmtDay(d.day)}: ${ORDER.map((b) => `${c[b]} ${LABEL[b].toLowerCase()}`).join(", ")}`}>
              {ORDER.map((b) => (c[b] ? <div key={b} className={`w-full first:rounded-b-sm last:rounded-t-sm ${FILL[b]}`} style={{ height: `${(c[b] / max) * 100}%` }} /> : null))}
              {total === 0 ? <div className="h-px w-full bg-white/10" /> : null}
            </li>
          );
        })}
      </ol>
      <div className="mt-1 flex justify-between text-[10px] text-zinc-500"><span>{fmtDay(data.days[0].day)}</span><span>{fmtDay(data.days[data.days.length - 1].day)}</span></div>
    </div>
  );
}
