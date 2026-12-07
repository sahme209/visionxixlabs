import Link from "next/link";
import { STAGE_LABEL, STAGE_ORDER, type Dependency, type DependencyBoard, type DependencyMove, type Stage } from "@/lib/founder/dependencies";

const usd = (n: number) => `$${n.toLocaleString("en-US", { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 })}`;
const fmtDay = (iso: string) => new Date(`${iso}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });

const URGENCY: Record<DependencyMove["urgency"], { label: string; dot: string }> = {
  overdue: { label: "Past due", dot: "bg-rose-400" },
  soon: { label: "Within 30 days", dot: "bg-amber-300" },
  samir: { label: "Needs you", dot: "bg-sky-300" },
  risk: { label: "High risk, ours not ready", dot: "bg-violet-300" },
  later: { label: "Next step", dot: "bg-zinc-500" },
};

function when(m: DependencyMove): string | null {
  if (!m.dep.due || m.daysLeft === null) return null;
  if (m.daysLeft < 0) return `${m.dep.due.what}: ${-m.daysLeft} day${m.daysLeft === -1 ? "" : "s"} ago`;
  if (m.daysLeft === 0) return `${m.dep.due.what}: today`;
  return `${m.dep.due.what}: in ${m.daysLeft} day${m.daysLeft === 1 ? "" : "s"} (${fmtDay(m.dep.due.on)})`;
}

/** Four steps from "planned" to "promoted"; a vendor item shows one plain line instead of a lane. */
function Lane({ stage }: { stage: Stage }) {
  if (stage === "vendor") return <p className="text-xs text-zinc-500">{STAGE_LABEL.vendor}</p>;
  const at = STAGE_ORDER.indexOf(stage);
  return (
    <div role="img" aria-label={STAGE_LABEL[stage]} className="flex items-center gap-1" title={STAGE_LABEL[stage]}>
      {STAGE_ORDER.map((s, i) => (
        <span key={s} className={`h-1.5 flex-1 rounded-full ${i <= at ? (stage === "promoted" ? "bg-emerald-300" : stage === "built" ? "bg-sky-300" : "bg-sky-300/60") : "bg-white/[0.08]"}`} />
      ))}
    </div>
  );
}

/** The page where the next step is taken, when there is one. */
function Go({ d }: { d: Dependency }) {
  if (!d.href) return null;
  return <Link href={d.href} className="text-xs text-zinc-300 underline underline-offset-4 hover:text-white">{d.hrefLabel ?? "Open"}</Link>;
}

function Item({ d }: { d: Dependency }) {
  return (
    <li className="grid gap-x-6 gap-y-1.5 border-t border-white/[0.06] py-3 first:border-t-0 sm:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)_7rem]">
      <div className="min-w-0">
        <p className="text-sm text-zinc-100">{d.name}</p>
        <p className="text-xs text-zinc-500">{d.usedFor}</p>
      </div>
      <div className="min-w-0 space-y-1.5">
        <Lane stage={d.stage} />
        <p className="text-xs text-zinc-400">{d.ours ? <><span className="text-zinc-300">{d.ours}</span>{" · "}</> : null}{d.next}{d.href ? " " : null}<Go d={d} /></p>
      </div>
      <p className="text-xs text-zinc-400 sm:text-right" title={d.costNote}>
        {d.side === "runs_on" ? (d.monthlyUsd === null ? "Not known" : `${usd(d.monthlyUsd)}/mo`) : d.costNote}
        <span className={`block ${d.risk === "high" ? "text-rose-300" : d.risk === "medium" ? "text-zinc-300" : "text-zinc-500"}`}>{d.risk} risk</span>
      </p>
    </li>
  );
}

/**
 * What V19 depends on: the steps that matter now first (past due, within 30 days, needs the founder,
 * high risk), then every outside product as a lane showing how far V19's own version beside it has come.
 */
export function DependencyBoardView({ board }: { board: DependencyBoard }) {
  const top = board.moves.filter((m) => m.urgency !== "later");
  return (
    <div className="space-y-6 pb-10">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Outside dependencies</h1>
        <p className="mt-1 max-w-2xl text-sm text-zinc-400">Every outside product V19 runs on or lets customers connect, and V19&apos;s own version beside it. The integration stays the default; ours is promoted later.</p>
      </div>

      {board.stale && (
        <p role="alert" className="rounded-xl border border-rose-400/30 bg-rose-400/[0.06] px-4 py-3 text-sm text-rose-100">
          This map was last checked {board.reviewedDaysAgo} days ago, so prices and statuses may be out of date. The monthly check is overdue.
        </p>
      )}

      <section aria-label="Do next" className="rounded-2xl border border-white/[0.08] bg-[#0f0f12] p-5">
        <h2 className="text-base font-medium text-zinc-50">Do next</h2>
        {top.length === 0 ? <p className="mt-2 text-sm text-zinc-400">Nothing urgent. Every remaining step is listed with its item below.</p> : (
          <ol className="mt-3 space-y-3">
            {top.map((m) => (
              <li key={m.dep.id} className="flex gap-3">
                <span aria-hidden className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${URGENCY[m.urgency].dot}`} />
                <div className="min-w-0">
                  <p className="text-sm text-zinc-100">{m.dep.next}{m.dep.href ? " " : null}<Go d={m.dep} /></p>
                  <p className="text-xs text-zinc-500">{URGENCY[m.urgency].label} · {m.dep.name}{when(m) ? ` · ${when(m)}` : ""}</p>
                </div>
              </li>
            ))}
          </ol>
        )}
      </section>

      <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        <div className="rounded-xl border border-white/[0.06] bg-white/[0.02] px-4 py-3"><dt className="text-xs text-zinc-500">Known outside spend</dt><dd className="mt-1 text-lg text-zinc-50">{usd(board.monthlyUsd)}<span className="text-sm text-zinc-500">/mo</span></dd>{board.unknownCosts > 0 && <dd className="text-xs text-zinc-500">{board.unknownCosts} not shown separately</dd>}</div>
        <div className="rounded-xl border border-white/[0.06] bg-white/[0.02] px-4 py-3"><dt className="text-xs text-zinc-500">Our own version built</dt><dd className="mt-1 text-lg text-zinc-50">{board.ownBuilt}<span className="text-sm text-zinc-500"> of {board.ownTotal}</span></dd></div>
        <div className="rounded-xl border border-white/[0.06] bg-white/[0.02] px-4 py-3"><dt className="text-xs text-zinc-500">Last checked</dt><dd className="mt-1 text-lg text-zinc-50">{fmtDay(board.reviewed)}</dd><dd className="text-xs text-zinc-500">Re-checked monthly</dd></div>
      </dl>

      {([["What V19 runs on", board.runsOn], ["What customers connect", board.customersConnect]] as const).map(([title, list]) => (
        <section key={title} aria-label={title} className="rounded-2xl border border-white/[0.08] bg-[#0f0f12] px-5 py-3">
          <h2 className="py-2 text-base font-medium text-zinc-50">{title}</h2>
          <ul>{list.map((d) => <Item key={d.id} d={d} />)}</ul>
        </section>
      ))}
      <p className="text-xs text-zinc-500">Prices are approximate public list prices or our own bills, checked {fmtDay(board.reviewed)}. Check before quoting them outside.</p>
    </div>
  );
}
