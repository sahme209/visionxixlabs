import Link from "next/link";
import { durationWords } from "@/lib/onboarding/timeToFirstDeploy";
import { STAGE_LABEL, type FunnelFilter, type FunnelReport } from "@/lib/founder/funnelStages";
import type { TrendSeries } from "@/lib/founder/trends";
import { TrendCards } from "./TrendCards";

const AUTO_CLS: Record<string, string> = { reminded: "text-emerald-200", due: "text-emerald-200", scheduled: "text-zinc-300", past: "text-zinc-300", none: "text-zinc-400" };
const when = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric" }) : "Never");

function href(f: FunnelFilter) {
  const q = new URLSearchParams();
  if (f.stage) q.set("stage", f.stage);
  if (f.channel) q.set("channel", f.channel);
  const s = q.toString();
  return s ? `/founder/funnel?${s}` : "/founder/funnel";
}

/** Every workspace placed in one funnel stage, with what V19 does on its own and what to do next. Read-only. */
export function FunnelView({ report, trends, filter }: { report: FunnelReport | null; trends: readonly TrendSeries[] | null; filter: FunnelFilter }) {
  return (
    <div className="max-w-6xl space-y-5 pb-10">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Funnel and accounts</h1>
        <p className="mt-1 max-w-3xl text-sm text-zinc-400">Every workspace in the one stage it is in now, how long it has been there, and what happens next. Click a stage or a channel to see the accounts behind the number.</p>
      </div>
      {report === null ? (
        <p role="status" className="rounded-2xl border border-white/10 bg-white/[0.04] p-5 text-sm text-zinc-100">The funnel could not be read right now. Nothing is shown rather than a partial count; reload to try again.</p>
      ) : report.total === 0 ? (
        <p className="rounded-2xl border border-white/8 bg-[#0f0f0f] p-5 text-sm text-zinc-400">No workspaces yet. The funnel fills in as soon as the first one is created.</p>
      ) : <Body r={report} trends={trends} filter={filter} />}
    </div>
  );
}

function Body({ r, trends, filter }: { r: FunnelReport; trends: readonly TrendSeries[] | null; filter: FunnelFilter }) {
  return (
    <>
      <nav aria-label="Funnel stages" className="grid gap-2 sm:grid-cols-2 lg:grid-cols-5">
        {r.stages.map((s) => {
          const on = filter.stage === s.stage;
          return (
            <Link key={s.stage} href={href({ ...filter, stage: on ? null : s.stage })} aria-current={on ? "true" : undefined} className={`rounded-xl border p-3.5 transition ${on ? "border-white/40 bg-white/[0.07]" : "border-white/8 bg-white/[0.02] hover:border-white/20"}`}>
              <p className="text-xs text-zinc-400">{s.label}</p>
              <p className="mt-1 text-2xl font-semibold tabular-nums">{s.count}</p>
              <p className="mt-0.5 text-[11px] text-zinc-500">{s.medianDays === null ? "None here" : `Typically ${s.medianDays} day${s.medianDays === 1 ? "" : "s"} here`}</p>
              <p className="mt-2 text-[11px] leading-snug text-zinc-300">{s.next}</p>
            </Link>
          );
        })}
      </nav>

      <p className="text-[13px] text-zinc-300">
        {r.timeToFirstDeploy
          ? <>Sign-up to first deployment: typically <span className="font-medium text-zinc-50">{durationWords(r.timeToFirstDeploy.ms)}</span>, across {r.timeToFirstDeploy.workspaces} workspace{r.timeToFirstDeploy.workspaces === 1 ? "" : "s"} that deployed.</>
          : "Sign-up to first deployment: no workspace has deployed yet."}
      </p>

      <section aria-labelledby="steps-heading" className="rounded-2xl border border-white/8 bg-[#0f0f0f] p-5">
        <h2 id="steps-heading" className="text-base font-medium text-zinc-50">Step by step</h2>
        <ol className="mt-3 grid gap-2 md:grid-cols-4">{r.steps.map((s) => {
          const leak = r.biggestLeak?.from === s.from;
          return (
            <li key={s.from} className={`rounded-xl border p-3 ${leak ? "border-rose-300/30 bg-rose-300/[0.05]" : "border-white/8"}`}>
              <p className="text-[11px] text-zinc-400">{s.from} → {s.to}</p>
              <p className="mt-1 text-xl font-semibold tabular-nums">{s.pct === null ? "—" : `${s.pct}%`}</p>
              <div className="mt-2 h-1.5 rounded-full bg-white/8"><div className={`h-1.5 rounded-full ${leak ? "bg-rose-300" : "bg-zinc-300"}`} style={{ width: `${s.pct ?? 0}%` }} /></div>
              <p className="mt-1.5 text-[11px] text-zinc-500">{s.converted} of {s.reached}{leak ? " · biggest leak" : ""}</p>
            </li>
          );
        })}</ol>
      </section>

      <section aria-labelledby="reminders-heading" className="rounded-2xl border border-white/10 bg-white/[0.02] p-5">
        <h2 id="reminders-heading" className="text-base font-medium text-zinc-50">Automatic setup reminders</h2>
        <p className="mt-0.5 text-xs text-zinc-400">V19 emails a workspace&apos;s owners once when it has no repository after 3 days, and once when it has a repository but no deployment after 4 days. Each email is recorded.</p>
        <dl className="mt-3 grid grid-cols-2 gap-4 sm:grid-cols-4">
          <div><dt className="text-xs text-zinc-500">Sent in 30 days</dt><dd className="mt-0.5 text-2xl font-semibold tabular-nums">{r.reminders.sent30}</dd></div>
          <div><dt className="text-xs text-zinc-500">Moved forward after one</dt><dd className="mt-0.5 text-2xl font-semibold tabular-nums">{r.reminders.advanced}</dd></div>
          <div><dt className="text-xs text-zinc-500">Going out next run</dt><dd className="mt-0.5 text-2xl font-semibold tabular-nums">{r.reminders.due}</dd></div>
          <div><dt className="text-xs text-zinc-500">Past the reminder window</dt><dd className="mt-0.5 text-2xl font-semibold tabular-nums">{r.reminders.past}</dd></div>
        </dl>
      </section>

      {trends && trends.length > 0 && <TrendCards series={trends} />}

      <section aria-labelledby="accounts-heading" className="rounded-2xl border border-white/8 bg-[#0f0f0f] p-5">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 id="accounts-heading" className="text-base font-medium text-zinc-50">{filter.stage ? STAGE_LABEL[filter.stage] : "All workspaces"}</h2>
          {(filter.stage || filter.channel) && <Link href="/founder/funnel" className="text-xs text-zinc-300 underline underline-offset-4">Clear filters</Link>}
        </div>
        {r.channels.length > 0 && (
          <nav aria-label="Sign-up channel" className="mt-2 flex flex-wrap gap-1.5 text-xs">
            {[...r.channels.map((c) => ({ key: c.channel as string, label: `${c.label} (${c.count})` })), ...(r.unrecordedChannel > 0 ? [{ key: "none", label: `Not recorded (${r.unrecordedChannel})` }] : [])].map((c) => {
              const on = filter.channel === c.key;
              return <Link key={c.key} href={href({ ...filter, channel: on ? null : (c.key as FunnelFilter["channel"]) })} aria-current={on ? "true" : undefined} className={`rounded-full border px-2.5 py-1 ${on ? "border-white/40 bg-white/10 text-white" : "border-white/10 text-zinc-400 hover:text-white"}`}>{c.label}</Link>;
            })}
          </nav>
        )}
        {r.accounts.length === 0 ? <p className="mt-3 text-sm text-zinc-500">No workspaces match these filters.</p> : (
          <div className="mt-3 overflow-x-auto"><table className="w-full min-w-[760px] text-left text-sm">
            <caption className="sr-only">Workspaces in the funnel, longest stuck first</caption>
            <thead className="text-xs text-zinc-500"><tr>{["Workspace", "Stage", "Days here", "Channel", "Last active", "What happens next"].map((h, i) => <th key={h} scope="col" className={`pb-1.5 pr-3 font-normal ${i === 2 ? "text-right" : ""}`}>{h}</th>)}</tr></thead>
            <tbody className="divide-y divide-white/[0.06]">{r.accounts.map((a) => (
              <tr key={a.organizationId}>
                <th scope="row" className="py-2 pr-3 font-normal"><Link href={`/founder/workspaces/${encodeURIComponent(a.organizationId)}`} className="text-zinc-100 underline-offset-4 hover:underline">{a.label}</Link></th>
                <td className="py-2 pr-3 text-zinc-300">{STAGE_LABEL[a.stage]}</td>
                <td className="py-2 pr-3 text-right tabular-nums text-zinc-200">{a.daysInStage}</td>
                <td className="py-2 pr-3 text-zinc-400">{a.channelLabel}</td>
                <td className="py-2 pr-3 text-zinc-400">{when(a.lastActiveAt)}</td>
                <td className={`py-2 text-xs ${AUTO_CLS[a.auto.state]}`}>{a.auto.text}{a.auto.at ? ` (${when(a.auto.at)})` : ""}</td>
              </tr>
            ))}</tbody>
          </table></div>
        )}
      </section>
      <p className="text-xs text-zinc-500">Paying means an active paid plan or money paid in the last 12 months. Gone quiet means no deployment or AI use for more than 14 days. Channel is the first sign-up source recorded for the workspace&apos;s first owner, only when they allowed site measurement.</p>
    </>
  );
}
