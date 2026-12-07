"use client";
import { useCallback, useEffect, useState } from "react";
import { StatusDot } from "@/components/cockpit/StatusDot";
import {
  boardSummary, entryPlace, entrySource, entryWait, HOLD_CHOICES, LANE_ERRORS, laneModeWord, laneStatusWord, laneTone, releaseLabel, timelineTime,
  type BoardEnvironment, type LaneBoardData, type LaneTimelineData,
} from "@/lib/deployLanes/lanePresentation";
import type { LaneBoardEntry, TimelineEntry } from "@/lib/deployLanes/laneKernel";

/**
 * Who's deploying right now (cockpit Runs). Every environment with who holds it, who is waiting and in
 * what order, any V19 deploys running at once, and the environment's own timeline of who did what, when.
 * Owners and admins turn one deploy at a time on per environment and can release a stuck hold.
 * Same words as the desktop board (lib/deployLanes/lanePresentation.ts). Refreshes every 15 seconds.
 */

type State = { kind: "loading" } | { kind: "error"; error: string } | { kind: "ready"; data: LaneBoardData };
const TIMELINE_TONE: Record<TimelineEntry["tone"], "idle" | "success" | "failed" | "attention"> = { neutral: "idle", good: "success", bad: "failed", attention: "attention" };

async function post(path: string, body: unknown): Promise<{ ok: boolean; error?: string }> {
  try {
    const res = await fetch(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    return await res.json() as { ok: boolean; error?: string };
  } catch { return { ok: false, error: "deploy_lanes_unavailable" }; }
}

export function DeployLaneBoard() {
  const [state, setState] = useState<State>({ kind: "loading" });
  const [open, setOpen] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/control/deploy-lanes", { cache: "no-store" });
      const body = await res.json() as { ok: boolean; data?: LaneBoardData; error?: string };
      setState((prev) => body.ok && body.data ? { kind: "ready", data: body.data } : prev.kind === "ready" ? prev : { kind: "error", error: body.error ?? "deploy_lanes_unavailable" });
    } catch {
      setState((prev) => (prev.kind === "ready" ? prev : { kind: "error", error: "deploy_lanes_unavailable" }));
    }
  }, []);
  useEffect(() => {
    void load();
    const timer = setInterval(() => { if (document.visibilityState === "visible") void load(); }, 15_000);
    return () => clearInterval(timer);
  }, [load]);

  const act = async (path: string, body: unknown, done: string) => {
    setNotice(null);
    const r = await post(path, body);
    setNotice(r.ok ? done : LANE_ERRORS[r.error ?? ""] ?? "That didn't go through. Try again.");
    await load();
  };

  return (
    <section aria-labelledby="deploy-lanes-heading" className="mb-8">
      <div className="flex flex-wrap items-baseline justify-between gap-3">
        <h2 id="deploy-lanes-heading" className="text-base font-medium">Who&apos;s deploying</h2>
        {state.kind === "ready" && <p className="text-[12px] text-zinc-400">{boardSummary(state.data)}</p>}
      </div>
      <p className="mt-1 text-xs leading-5 text-zinc-400">Turn on one deploy at a time for an environment and V19 makes everyone take turns, across every repository and pipeline that deploys there: V19 deploys, and GitHub Actions runs once the V19 App is that environment&apos;s deployment protection rule. Everyone sees who holds it and who is next.</p>
      {notice && <p role="status" className="mt-3 text-[12px] text-zinc-300">{notice}</p>}
      {state.kind === "loading" && <p role="status" className="cockpit-loading mt-4">Reading who is deploying…</p>}
      {state.kind === "error" && <div role="alert" className="cockpit-notice mt-4"><p>{LANE_ERRORS[state.error] ?? LANE_ERRORS.deploy_lanes_unavailable}</p><button type="button" className="cockpit-btn cockpit-btn-sm" onClick={() => { setState({ kind: "loading" }); void load(); }}>Try again</button></div>}
      {state.kind === "ready" && state.data.conflicts.length > 0 && (
        <div className="cockpit-card mt-4" aria-label="Conflicts in the last 24 hours">
          <StatusDot tone="failed" label={`${state.data.conflicts.length} ${state.data.conflicts.length === 1 ? "conflict" : "conflicts"} in the last 24 hours`} />
          <ul className="mt-2 space-y-1.5">{state.data.conflicts.slice(0, 5).map((c) => <li key={c.id} className="text-[12px] leading-5 text-zinc-300"><span className="text-zinc-500">{timelineTime(c.at, new Date())} · {c.environment} · </span>{c.detail}</li>)}</ul>
        </div>
      )}
      {state.kind === "ready" && (state.data.environments.length === 0
        ? <p className="cockpit-empty mt-4">No environments yet. Add them in the desktop app under Settings → Environments; each one gets its own lane here.</p>
        : <ul className="mt-4 divide-y divide-white/[0.07] border-y border-white/[0.07]">
          {state.data.environments.map((env) => <LaneRow key={env.environmentId} env={env} canManage={state.data.canManage} expanded={open === env.environmentId} onToggle={() => setOpen((o) => (o === env.environmentId ? null : env.environmentId))} act={act} />)}
        </ul>)}
    </section>
  );
}

function LaneRow({ env, canManage, expanded, onToggle, act }: { env: BoardEnvironment; canManage: boolean; expanded: boolean; onToggle: () => void; act: (path: string, body: unknown, done: string) => Promise<void> }) {
  const tone = laneTone(env);
  const panelId = `lane-${env.environmentId}`;
  return (
    <li className="py-4">
      {/* Balance: every lane uses the same three columns (who it is, what is happening, the action), so rows line up and none trails off half empty. */}
      <div className="grid items-center gap-x-6 gap-y-2 lg:grid-cols-[minmax(0,17rem)_minmax(0,1fr)_auto]">
        <div className="min-w-0">
          <p className="flex flex-wrap items-center gap-2 text-sm text-zinc-100">{env.name}<span className="rounded-full bg-white/5 px-2 py-0.5 text-[12px] text-zinc-400">{env.tier}</span><StatusDot tone={tone} label={laneStatusWord(env)} /></p>
          <p className="mt-1 text-[12px] text-zinc-500">{laneModeWord(env)}{env.mode === "one_at_a_time" && env.needsApproval ? " · GitHub runs wait for an approver on their turn" : ""}</p>
        </div>
        <div className="min-w-0">
          <LaneTrack env={env} />
          <p className="text-[13px] leading-5 text-zinc-300">{env.sentence}</p>
        </div>
        <button type="button" className="cockpit-btn cockpit-btn-sm" aria-expanded={expanded} aria-controls={panelId} onClick={onToggle}>{expanded ? "Close" : env.queue.length ? `Line (${env.queue.length}) and timeline` : "Timeline and settings"}</button>
      </div>
      {expanded && <div id={panelId} className="mt-4 grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <div>
          <h3 className="text-[13px] font-medium text-zinc-200">Line</h3>
          {!env.holder && env.queue.length === 0 && env.running.length === 0
            ? <p className="mt-2 text-[12px] text-zinc-400">Nobody holds {env.name} and nobody is waiting.</p>
            : <ol className="mt-2 space-y-2">
              {env.holder && <LaneEntry entry={env.holder} canManage={canManage} act={act} />}
              {env.queue.map((q) => <LaneEntry key={q.claimId} entry={q} canManage={canManage} act={act} />)}
              {env.running.filter(() => !env.holder || env.holder.state !== "active" || env.running.length > 1).map((r) => <li key={r.executionId} className="flex items-center justify-between gap-3 rounded-lg border border-white/8 px-3 py-2"><span className="min-w-0 text-[12px] text-zinc-300"><span className="text-zinc-100">{r.actorLabel}</span> · {r.repositoryFullName}{r.ref ? `@${r.ref}` : ""} · V19 deploy running {r.minutes} min</span>{env.overlap && <StatusDot tone="failed" label="At the same time" />}</li>)}
            </ol>}
          {canManage && <LaneSettings env={env} act={act} />}
        </div>
        <LaneTimeline environmentId={env.environmentId} name={env.name} />
      </div>}
    </li>
  );
}

/** The lane as a picture: who holds it, then the line in order. The sentence under it says the same in words. */
function LaneTrack({ env }: { env: BoardEnvironment }) {
  const who = (label: string) => label.split("@")[0];
  const repo = (name: string) => name.split("/").pop() ?? name;
  const running = env.running.filter(() => !env.holder || env.holder.state !== "active" || env.running.length > 1);
  if (!env.holder && !env.queue.length && !running.length) return null;
  return (
    <span className="cockpit-lane-track" aria-hidden="true">
      {env.holder && <span data-state={env.holder.state === "active" ? "deploying" : "turn"} data-tip={`${who(env.holder.actorLabel)} ${env.holder.state === "active" ? "is deploying" : "has the turn for"} ${env.holder.repositoryFullName} · ${env.holder.minutes} min`}><b>{who(env.holder.actorLabel)}</b>{repo(env.holder.repositoryFullName)} · {env.holder.minutes} min</span>}
      {running.map((r) => <span key={r.executionId} data-state={env.overlap ? "overlap" : "deploying"} data-tip={`${who(r.actorLabel)} is deploying ${r.repositoryFullName} · ${r.minutes} min${env.overlap ? " · overlaps another deploy" : ""}`}><b>{who(r.actorLabel)}</b>{repo(r.repositoryFullName)} · {r.minutes} min</span>)}
      {env.queue.map((q) => <span key={q.claimId} data-state="waiting" data-tip={`${q.mine ? "You are" : `${who(q.actorLabel)} is`} number ${q.position} in line with ${q.repositoryFullName}`}><i>{q.position}</i><b>{q.mine ? "You" : who(q.actorLabel)}</b>{repo(q.repositoryFullName)}</span>)}
    </span>
  );
}

function LaneEntry({ entry, canManage, act }: { entry: LaneBoardEntry; canManage: boolean; act: (path: string, body: unknown, done: string) => Promise<void> }) {
  const label = releaseLabel(entry, canManage);
  return (
    <li className="flex items-center justify-between gap-3 rounded-lg border border-white/8 px-3 py-2">
      <span className="min-w-0 text-[12px] leading-5 text-zinc-300">
        <span className="mr-2 inline-block min-w-10 text-zinc-500">{entryPlace(entry)}</span>
        <span className="text-zinc-100">{entry.mine ? `${entry.actorLabel} (you)` : entry.actorLabel}</span> · {entry.repositoryFullName}{entry.ref ? `@${entry.ref}` : ""} · {entrySource(entry)} · {entryWait(entry)}
      </span>
      {label && <button type="button" className="cockpit-btn cockpit-btn-sm" onClick={() => {
        if (entry.position === null && !window.confirm(`Release ${entry.actorLabel}'s hold? If that deploy is still running, the next one may overlap it. Everyone subscribed gets a conflict alert.`)) return;
        void act("/api/control/deploy-lanes/release", { claimId: entry.claimId }, entry.position === null ? "Hold released. The next deploy may go." : entry.mine ? "You left the line." : "Removed from the line.");
      }}>{label}</button>}
    </li>
  );
}

function LaneSettings({ env, act }: { env: BoardEnvironment; act: (path: string, body: unknown, done: string) => Promise<void> }) {
  const [mode, setMode] = useState(env.mode);
  const [hold, setHold] = useState(env.maxHoldMinutes);
  const changed = mode !== env.mode || hold !== env.maxHoldMinutes;
  const holds = HOLD_CHOICES.includes(env.maxHoldMinutes) ? HOLD_CHOICES : [...HOLD_CHOICES, env.maxHoldMinutes].sort((a, b) => a - b);
  return (
    <form className="mt-4 rounded-xl border border-white/8 p-4" onSubmit={(e) => { e.preventDefault(); void act("/api/control/deploy-lanes/settings", { environmentId: env.environmentId, mode, maxHoldMinutes: hold }, mode === "one_at_a_time" ? `${env.name} now runs one deploy at a time.` : `${env.name} allows several deploys at once.`); }}>
      <fieldset>
        <legend className="text-[13px] font-medium text-zinc-200">Deploys to {env.name}</legend>
        <label className="mt-3 flex items-start gap-2 text-[12px] text-zinc-300"><input type="radio" name={`mode-${env.environmentId}`} checked={mode === "one_at_a_time"} onChange={() => setMode("one_at_a_time")} className="mt-0.5" /><span><span className="text-zinc-100">One at a time.</span> Others wait their turn in the order they asked; rollbacks go first in line. GitHub runs join the line when the V19 App is this environment&apos;s deployment protection rule.</span></label>
        <label className="mt-2 flex items-start gap-2 text-[12px] text-zinc-300"><input type="radio" name={`mode-${env.environmentId}`} checked={mode === "off"} onChange={() => setMode("off")} className="mt-0.5" /><span><span className="text-zinc-100">Several at once.</span> V19 still shows who is deploying and raises a conflict when two V19 deploys run together.</span></label>
      </fieldset>
      <label className="mt-3 flex flex-wrap items-center gap-2 text-[12px] text-zinc-300">Longest a deploy may hold it
        <select value={hold} onChange={(e) => setHold(Number(e.target.value))} disabled={mode === "off"} className="rounded-md border border-white/10 bg-black px-2 py-1 text-[12px] text-zinc-100">{holds.map((m) => <option key={m} value={m}>{m < 60 ? `${m} min` : `${m / 60} h`}</option>)}</select>
      </label>
      <p className="mt-2 text-[12px] leading-5 text-zinc-500">After that, V19 lets the next deploy go and raises a conflict so someone checks the earlier one really finished. Every change is in the audit log.</p>
      <button type="submit" disabled={!changed} className="cockpit-btn cockpit-btn-primary cockpit-btn-sm mt-3">Save</button>
    </form>
  );
}

function LaneTimeline({ environmentId, name }: { environmentId: string; name: string }) {
  const [days, setDays] = useState(7);
  const [data, setData] = useState<LaneTimelineData | null | "error">(null);
  useEffect(() => {
    let live = true;
    setData(null);
    fetch(`/api/control/deploy-lanes/timeline?environment=${encodeURIComponent(environmentId)}&days=${days}`, { cache: "no-store" })
      .then((r) => r.json() as Promise<{ ok: boolean; data?: LaneTimelineData }>)
      .then((b) => { if (live) setData(b.ok && b.data ? b.data : "error"); })
      .catch(() => { if (live) setData("error"); });
    return () => { live = false; };
  }, [environmentId, days]);
  const now = new Date();
  return (
    <div>
      <div className="flex items-center justify-between gap-3">
        <h3 className="text-[13px] font-medium text-zinc-200">Who did what, when</h3>
        <div role="group" aria-label="Timeline range" className="flex gap-1">{[1, 7, 30].map((d) => <button key={d} type="button" aria-pressed={days === d} onClick={() => setDays(d)} className={`rounded-md px-2 py-0.5 text-[12px] ${days === d ? "bg-white/10 text-zinc-100" : "text-zinc-400 hover:text-zinc-200"}`}>{d === 1 ? "24 h" : `${d} days`}</button>)}</div>
      </div>
      {data === null && <p className="mt-2 text-[12px] text-zinc-400">Reading the timeline…</p>}
      {data === "error" && <div role="alert" className="cockpit-notice mt-2"><p>The timeline could not be read. Try again in a moment.</p></div>}
      {data && data !== "error" && (data.entries.length === 0
        ? <p className="mt-2 text-[12px] text-zinc-400">Nothing happened on {name} in this period.</p>
        : <ol className="mt-2 max-h-96 space-y-1 overflow-y-auto pr-1">{data.entries.map((e) => (
          <li key={e.id} className="grid grid-cols-[5.5rem_minmax(0,1fr)] gap-2 py-1 text-[12px] leading-5">
            <time dateTime={e.at} title={new Date(e.at).toString()} className="tabular-nums text-zinc-500">{timelineTime(e.at, now)}</time>
            <span className="min-w-0 text-zinc-300">{e.tone !== "neutral" && <StatusDot tone={TIMELINE_TONE[e.tone]} label="" className="mr-1 align-middle" />}<span className="text-zinc-100">{e.who}</span> · {e.what}{e.link && <> · <a href={e.link} target="_blank" rel="noreferrer" className="underline underline-offset-2">run</a></>}</span>
          </li>))}</ol>)}
    </div>
  );
}
