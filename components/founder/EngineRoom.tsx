"use client";

import { useState } from "react";
import { AutoRefresh } from "./AutoRefresh";
import type { EngineOverview } from "@/lib/engine/engineOverview.server";
import { URGENT, engineJobAnchor, type EngineJobState, type EngineJobView } from "@/lib/engine/engineStatus";
import type { Cadence } from "@/lib/engine/engineSchedule";

const STATE_TEXT: Record<EngineJobState, string> = {
  failing: "Failing",
  timed_out: "Ran out of time",
  late: "Late",
  slowing: "Slowing down",
  not_wired: "Never scheduled",
  never_ran: "Waiting for a run",
  idle: "Idle",
  running: "Running",
  healthy: "Healthy",
};

const STATE_DOT: Record<EngineJobState, string> = {
  failing: "bg-rose-400",
  timed_out: "bg-rose-400",
  late: "bg-amber-300",
  slowing: "bg-amber-300",
  not_wired: "bg-amber-300",
  never_ran: "bg-zinc-600",
  idle: "bg-zinc-400",
  running: "bg-sky-400",
  healthy: "bg-emerald-400",
};

const CADENCE_TEXT: Record<Cadence, string> = {
  every_minute: "Every minute",
  minutes: "Every few minutes",
  hourly: "Hourly",
  daily: "Daily",
  weekly_or_less: "Weekly or monthly",
};
const CADENCE_ORDER: Cadence[] = ["every_minute", "minutes", "hourly", "daily", "weekly_or_less"];

function relative(iso: string | null, now: number, future = false): string {
  if (!iso) return future ? "not scheduled" : "never";
  const diff = Math.round((Date.parse(iso) - now) / 60_000) * (future ? 1 : -1);
  if (diff < 1) return future ? "in under a minute" : "just now";
  const text = diff < 60 ? `${diff} min` : diff < 48 * 60 ? `${Math.round(diff / 60)} h` : `${Math.round(diff / 1440)} days`;
  return future ? `in ${text}` : `${text} ago`;
}

function seconds(ms: number | null): string {
  if (ms === null) return "";
  return ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(ms < 10_000 ? 1 : 0)} s`;
}

/** The last runs as a strip of marks, oldest on the left, so a pattern shows at a glance. */
function RunStrip({ job }: { job: EngineJobView }) {
  const runs = [...job.recent].reverse();
  const empty = Math.max(0, 12 - runs.length);
  return (
    <span className="flex items-center gap-[3px]" role="img" aria-label={runs.length ? `Last ${runs.length} runs: ${runs.filter((r) => r.outcome === "ok").length} fine, ${runs.filter((r) => r.outcome === "failed" || r.outcome === "timed_out").length} failed` : "No runs yet"}>
      {Array.from({ length: empty }, (_, i) => <span key={`e${i}`} className="h-3 w-1.5 rounded-sm bg-white/[0.06]" />)}
      {runs.map((r) => (
        <span
          key={r.at}
          title={`${new Date(r.at).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })} · ${r.outcome === "timed_out" ? "ran out of time" : r.outcome}${r.durationMs !== null ? ` · ${seconds(r.durationMs)}` : ""}${r.note ? ` · ${r.note}` : ""}`}
          className={`h-3 w-1.5 rounded-sm ${r.outcome === "ok" ? "bg-emerald-400/80" : r.outcome === "running" ? "bg-sky-400 motion-safe:animate-pulse" : "bg-rose-400"}`}
        />
      ))}
    </span>
  );
}

function NeedsYou({ job, now }: { job: EngineJobView; now: number }) {
  return (
    <li id={engineJobAnchor(job.path)} className="scroll-mt-4 rounded-xl border border-white/10 bg-white/[0.03] p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="flex items-center gap-2 text-sm font-medium text-zinc-50"><span aria-hidden className={`h-2 w-2 rounded-full ${STATE_DOT[job.state]}`} />{job.name}<span className="text-xs font-normal text-zinc-500">{STATE_TEXT[job.state]}</span></p>
        <RunStrip job={job} />
      </div>
      <p className="mt-2 text-sm text-zinc-200">{job.headline}</p>
      {job.recovery && <p className="mt-1 text-sm text-zinc-300">{job.recovery}</p>}
      {job.nextStep && <p className="mt-1 text-sm text-zinc-400">{job.nextStep}</p>}
      <p className="mt-2 font-mono text-[11px] text-zinc-500">{job.path} · {job.scheduleText} · next {relative(job.nextRunAt, now, true)}</p>
    </li>
  );
}

function JobRow({ job, now }: { job: EngineJobView; now: number }) {
  return (
    <li id={engineJobAnchor(job.path)} className="scroll-mt-4 grid grid-cols-[1fr_auto] items-center gap-x-4 gap-y-1 px-3 py-2.5 sm:grid-cols-[minmax(0,1fr)_auto_10rem]">
      <div className="min-w-0">
        <p className="flex items-center gap-2 truncate text-sm text-zinc-100"><span aria-hidden className={`h-1.5 w-1.5 shrink-0 rounded-full ${STATE_DOT[job.state]}`} /><span className="truncate">{job.name}</span><span className="sr-only">{STATE_TEXT[job.state]}</span></p>
        <p className="truncate pl-3.5 text-xs text-zinc-500">{job.scheduleText}{job.typicalMs !== null ? ` · usually ${seconds(job.typicalMs)}` : ""}</p>
      </div>
      <RunStrip job={job} />
      <p className="col-span-2 pl-3.5 text-xs text-zinc-400 sm:col-span-1 sm:pl-0 sm:text-right">{job.state === "running" ? "Running now" : `Ran ${relative(job.lastRunAt, now)}`}<span className="text-zinc-600"> · </span>next {relative(job.nextRunAt, now, true)}</p>
    </li>
  );
}

export function EngineRoom({ overview }: { overview: EngineOverview }) {
  const now = Date.parse(overview.generatedAt);
  const [show, setShow] = useState<"all" | "attention">("all");
  const urgent = overview.jobs.filter((j) => URGENT.has(j.state));
  const rest = overview.jobs.filter((j) => !urgent.includes(j));
  const groups = CADENCE_ORDER.map((c) => ({ cadence: c, jobs: rest.filter((j) => j.cadence === c) })).filter((g) => g.jobs.length);
  const tone = overview.verdict.tone === "failure" ? "text-rose-300" : overview.verdict.tone === "attention" ? "text-amber-200" : "text-emerald-300";
  return (
    <div className="space-y-6 pb-10">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Engine</h1>
          <p className="mt-1 text-sm text-zinc-400">Every scheduled job that keeps V19 running: what ran, what failed, what is late.</p>
        </div>
        <AutoRefresh generatedAt={overview.generatedAt} />
      </div>

      <p className={`text-lg font-medium ${tone}`} aria-live="polite">{overview.verdict.text}</p>
      {!overview.recorded && <p className="text-sm text-amber-200">Run history can&apos;t be read yet (the engine run table may not be in this database). Jobs still run; they just aren&apos;t shown here.</p>}

      {urgent.length > 0 && (
        <section aria-labelledby="engine-attention">
          <h2 id="engine-attention" className="mb-2 text-sm font-medium text-zinc-300">Needs you</h2>
          <ul className="grid gap-3 lg:grid-cols-2">{urgent.map((j) => <NeedsYou key={j.path} job={j} now={now} />)}</ul>
        </section>
      )}

      {rest.length > 0 && (
        <section aria-labelledby="engine-all" className="space-y-4">
          <div className="flex items-center justify-between">
            <h2 id="engine-all" className="text-sm font-medium text-zinc-300">{urgent.length ? "Everything else" : "All jobs"}</h2>
            {urgent.length > 0 && (
              <button type="button" onClick={() => setShow(show === "all" ? "attention" : "all")} className="rounded-md bg-white/5 px-2 py-0.5 text-xs text-zinc-300 hover:bg-white/10" aria-pressed={show === "attention"}>
                {show === "all" ? "Hide healthy jobs" : "Show healthy jobs"}
              </button>
            )}
          </div>
          {show === "all" && groups.map((g) => (
            <div key={g.cadence}>
              <h3 className="mb-1 text-xs uppercase tracking-wide text-zinc-500">{CADENCE_TEXT[g.cadence]} <span className="text-zinc-600">· {g.jobs.length}</span></h3>
              <ul className="divide-y divide-white/[0.06] rounded-xl border border-white/10 bg-white/[0.02]">{g.jobs.map((j) => <JobRow key={j.path} job={j} now={now} />)}</ul>
            </div>
          ))}
        </section>
      )}
      <p className="text-xs text-zinc-500">Times are when each run started. A run counts as failed when the job answers with an error or <code>ok: false</code>; runs are kept 14 days.</p>
    </div>
  );
}
