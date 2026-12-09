import { workspaceLabel } from "@/lib/founder/business";
import type { FeatureAdoption, FeatureRow } from "@/lib/founder/featureAdoption";
import { BTN_SECONDARY } from "./buttons";

const pct = (v: number) => `${Math.round(v * 100)}%`;

function change(f: FeatureRow): { text: string; tone: string } {
  if (f.last30 === f.prev30) return { text: f.last30 === 0 ? "Not used" : "Same as the 30 days before", tone: "text-zinc-500" };
  if (f.prev30 === 0) return { text: `New: ${f.last30} started`, tone: "text-emerald-300" };
  const up = f.last30 > f.prev30;
  return { text: `${up ? "Up" : "Down"} from ${f.prev30}`, tone: up ? "text-emerald-300" : "text-rose-300" };
}

/** Eight tiny bars: workspaces per week, oldest first, scaled to the feature's own busiest week. */
function WeeklyBars({ weekly }: { weekly: number[] }) {
  const max = Math.max(1, ...weekly);
  return (
    <span role="img" aria-label={`Workspaces per week, last ${weekly.length} weeks, oldest first: ${weekly.join(", ")}`} className="hidden h-4 w-16 shrink-0 items-end gap-[2px] sm:flex">
      {weekly.map((n, i) => (
        <span key={i} title={`${n} workspace${n === 1 ? "" : "s"}`} className={`flex-1 rounded-sm ${n === 0 ? "bg-white/[0.08]" : "bg-sky-300/70"}`} style={{ height: `${n === 0 ? 2 : Math.max(3, Math.round((n / max) * 16))}px` }} />
      ))}
    </span>
  );
}

/** Which V19 features customer workspaces actually use, last 30 days against the 30 before. Read-only. */
export function FeatureAdoptionView({ data }: { data: { adoption: FeatureAdoption; capped: boolean } | null }) {
  return (
    <section aria-labelledby="adoption-heading" className="rounded-2xl border border-white/8 bg-[#0f0f0f] p-5">
      <div className="flex flex-wrap items-center gap-3">
        <h2 id="adoption-heading" className="text-base font-medium text-zinc-50">Feature adoption</h2>
        {data && <a href="/api/founder/features-csv" className={`ml-auto ${BTN_SECONDARY}`}>Download CSV</a>}
      </div>
      {data === null ? (
        <p role="status" className="mt-2 text-sm text-zinc-300">Feature records could not be read right now. Nothing is shown rather than a guess; reload to try again.</p>
      ) : <Body a={data.adoption} capped={data.capped} />}
    </section>
  );
}

function Body({ a, capped }: { a: FeatureAdoption; capped: boolean }) {
  return (
    <>
      <p className="mt-1 max-w-3xl text-sm text-zinc-300">{a.headline}</p>
      <p className="mt-1 text-[11px] text-zinc-500">
        Counted from the records each feature writes when it is used, in customer workspaces only. Active workspaces: {a.activeWorkspaces}, the ones that deployed or used any of these features in the last 30 days. The small bars show workspaces per week over the last 8 weeks.
        {capped && " Only the first 20,000 records of a feature were read, so some counts may be low."}
      </p>
      <ul className="mt-4 space-y-3">
        {a.features.map((f) => <Feature key={f.id} f={f} active={a.activeWorkspaces} />)}
      </ul>
    </>
  );
}

function Feature({ f, active }: { f: FeatureRow; active: number }) {
  if (!f.read) {
    return (
      <li className="grid grid-cols-[10rem_1fr] items-baseline gap-3 text-sm sm:grid-cols-[12rem_1fr]">
        <span className="text-zinc-200">{f.label}</span>
        <span className="text-zinc-400">Not read. These records could not be read, so nothing here means zero.</span>
      </li>
    );
  }
  const c = change(f);
  return (
    <li className="text-sm">
      <div className="grid grid-cols-[10rem_1fr] items-center gap-3 sm:grid-cols-[12rem_1fr_9rem]">
        <span className="text-zinc-100" title={`Counted when ${f.what}.`}>{f.label}</span>
        <div className="flex items-center gap-3">
          <div aria-hidden="true" className="h-2 flex-1 overflow-hidden rounded-full bg-white/[0.06]">
            <div className="h-full rounded-full bg-sky-300/70" style={{ width: `${f.share === null ? 0 : Math.max(f.last30 > 0 ? 2 : 0, Math.round(f.share * 100))}%` }} />
          </div>
          <WeeklyBars weekly={f.weekly} />
          <span className="w-36 shrink-0 text-right tabular-nums text-zinc-200">{f.last30} of {active}{f.share !== null && f.last30 > 0 ? ` (${pct(f.share)})` : ""}</span>
        </div>
        <span className={`hidden text-right text-xs sm:block ${c.tone}`}>{c.text}</span>
      </div>
      {(f.users.length > 0 || f.stopped.length > 0) && (
        <details className="mt-1 pl-0 sm:pl-[12.75rem]">
          <summary className="cursor-pointer text-xs text-zinc-400 hover:text-zinc-200">Who{f.started.length > 0 ? ` · ${f.started.length} started` : ""}{f.stopped.length > 0 ? ` · ${f.stopped.length} stopped` : ""}</summary>
          <ul className="mt-1 space-y-0.5 text-xs">
            {f.users.map((u) => (
              <li key={u.org} className="flex gap-2">
                <a href={`/founder/workspaces/${encodeURIComponent(u.org)}`} className="text-zinc-100 hover:underline">{workspaceLabel(u.org)}</a>
                <span className="text-zinc-500">{u.uses} use{u.uses === 1 ? "" : "s"}{f.started.includes(u.org) ? ", new this month" : ""}</span>
              </li>
            ))}
            {f.stopped.slice(0, 8).map((org) => (
              <li key={`s-${org}`} className="flex gap-2">
                <a href={`/founder/workspaces/${encodeURIComponent(org)}`} className="text-zinc-100 hover:underline">{workspaceLabel(org)}</a>
                <span className="text-rose-300">stopped: used it in the 30 days before, not since</span>
              </li>
            ))}
          </ul>
        </details>
      )}
    </li>
  );
}
