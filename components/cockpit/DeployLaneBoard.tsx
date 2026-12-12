"use client";
import { useCallback, useEffect, useState } from "react";
import { StatusDot } from "@/components/cockpit/StatusDot";
import {
  boardSummary, entryPlace, entrySource, entryWait, HOLD_CHOICES, LANE_ERRORS, laneModeWord, laneStatusWord, laneTone, releaseLabel, timelineTime,
  type BoardEnvironment, type LaneBoardData, type LaneTimelineData,
} from "@/lib/deployLanes/lanePresentation";
import { freshness, holdGauge, orderEnvironments, whatNeedsYou, type FocusItem } from "@/lib/deployLanes/laneFocus";
import type { LaneBoardEntry, TimelineEntry } from "@/lib/deployLanes/laneKernel";

/**
 * Who's deploying right now (cockpit Runs). Every environment with who holds it, who is waiting and in
 * what order, any V19 deploys running at once, and the environment's own timeline of who did what, when.
 * Owners and admins turn one deploy at a time on per environment and can release a stuck hold.
 * Same words as the desktop board (lib/deployLanes/lanePresentation.ts). Refreshes every 15 seconds.
 * What needs the viewer sits first, lanes are ordered by urgency, each holder's time shows against its
 * limit, and the board says how fresh it is (lib/deployLanes/laneFocus.ts).
 */

type State = { kind: "loading" } | { kind: "error"; error: string } | { kind: "ready"; data: LaneBoardData };
type Act = (key: string, path: string, body: unknown, done: string) => Promise<void>;
type Ctx = { canManage: boolean; act: Act; pending: string | null };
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
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, setPending] = useState<string | null>(null);
  const [lastOkAt, setLastOkAt] = useState<number | null>(null);
  const [failing, setFailing] = useState(false);
  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/control/deploy-lanes", { cache: "no-store" });
      const body = await res.json() as { ok: boolean; data?: LaneBoardData; error?: string };
      if (body.ok && body.data) { setLastOkAt(Date.now()); setFailing(false); } else setFailing(true);
      setState((prev) => body.ok && body.data ? { kind: "ready", data: body.data } : prev.kind === "ready" ? prev : { kind: "error", error: body.error ?? "deploy_lanes_unavailable" });
    } catch {
      setFailing(true);
      setState((prev) => (prev.kind === "ready" ? prev : { kind: "error", error: "deploy_lanes_unavailable" }));
    }
  }, []);
  useEffect(() => {
    void load();
    const timer = setInterval(() => { if (document.visibilityState === "visible") void load(); }, 15_000);
    return () => clearInterval(timer);
  }, [load]);
  useEffect(() => {
    if (!notice?.ok) return;
    const t = setTimeout(() => setNotice(null), 6_000);
    return () => clearTimeout(t);
  }, [notice]);

  const act: Act = async (key, path, body, done) => {
    setNotice(null);
    setPending(key);
    try {
      const r = await post(path, body);
      setNotice(r.ok ? { ok: true, text: done } : { ok: false, text: LANE_ERRORS[r.error ?? ""] ?? "That didn't go through. Try again." });
      await load();
    } finally { setPending(null); }
  };
  const goTo = (environmentId: string) => {
    setOpen(environmentId);
    requestAnimationFrame(() => document.getElementById(`lane-row-${environmentId}`)?.scrollIntoView({ block: "nearest", behavior: "smooth" }));
  };
  const ready = state.kind === "ready" ? state.data : null;
  const focus = ready ? whatNeedsYou(ready) : [];
  const ctx: Ctx = { canManage: ready?.canManage ?? false, act, pending };

  return (
    <section aria-labelledby="deploy-lanes-heading" className="mb-8 mt-4">
      <div className="flex flex-wrap items-baseline justify-between gap-3">
        <h2 id="deploy-lanes-heading" className="text-base font-medium">Who&apos;s deploying</h2>
        <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
          {ready && <p className="text-[12px] text-zinc-400">{boardSummary(ready)}</p>}
          {state.kind !== "loading" && <Freshness lastOkAt={lastOkAt} failing={failing} />}
        </div>
      </div>
      <p className="mt-1 text-xs leading-5 text-zinc-400">Who holds each environment right now, and who is next.</p>
      {notice && <p role={notice.ok ? "status" : "alert"} className={`mt-3 text-[12px] ${notice.ok ? "text-zinc-300" : "text-rose-200"}`}>{notice.text}</p>}
      {focus.length > 0 && <NeedsYou items={focus} ctx={ctx} onOpen={goTo} />}
      {state.kind === "loading" && <p role="status" className="cockpit-loading mt-4">Reading who is deploying…</p>}
      {state.kind === "error" && <div role="alert" className="cockpit-notice mt-4"><p>{LANE_ERRORS[state.error] ?? LANE_ERRORS.deploy_lanes_unavailable}</p><button type="button" className="cockpit-btn cockpit-btn-sm" onClick={() => { setState({ kind: "loading" }); void load(); }}>Try again</button></div>}
      {ready && ready.conflicts.length > 0 && (
        <details className="cockpit-card mt-4">
          <summary className="cursor-pointer list-none"><StatusDot tone="failed" label={`${ready.conflicts.length} ${ready.conflicts.length === 1 ? "conflict" : "conflicts"} in the last 24 hours`} /></summary>
          <ul className="mt-2 space-y-1.5">{ready.conflicts.slice(0, 5).map((c) => <li key={c.id} className="text-[12px] leading-5 text-zinc-300"><span className="text-zinc-500">{timelineTime(c.at, new Date())} · {c.environment} · </span>{c.detail}</li>)}</ul>
        </details>
      )}
      {ready && (ready.environments.length === 0
        ? <p className="cockpit-empty mt-4">No environments yet. Add them in the desktop app under Settings → Environments; each one gets its own lane here.</p>
        : <ul className="mt-4 divide-y divide-white/[0.07] border-y border-white/[0.07]">
          {orderEnvironments(ready.environments).map((env) => <LaneRow key={env.environmentId} env={env} ctx={ctx} expanded={open === env.environmentId} onToggle={() => setOpen((o) => (o === env.environmentId ? null : env.environmentId))} />)}
        </ul>)}
    </section>
  );
}

/** "Live · updated 4 s ago", ticking on its own so the board does not redraw every second. */
function Freshness({ lastOkAt, failing }: { lastOkAt: number | null; failing: boolean }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1_000); return () => clearInterval(t); }, []);
  const f = freshness(lastOkAt, now, failing);
  return <p role={f.stale ? "alert" : undefined} className={`text-[12px] tabular-nums ${f.stale ? "text-rose-200" : "text-zinc-400"}`}><StatusDot tone={f.stale ? "failed" : "success"} label="" className="mr-1.5 align-middle" />{f.words}</p>;
}

function NeedsYou({ items, ctx, onOpen }: { items: FocusItem[]; ctx: Ctx; onOpen: (environmentId: string) => void }) {
  return (
    <div className="cockpit-card mt-4" aria-label="Needs you">
      <p className="text-[12px] font-medium text-zinc-400">Needs you</p>
      <ul className="mt-2 space-y-3">{items.map((i) => (
        <li key={i.id} className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-3">
          <div className="min-w-0">
            <p className="text-[13px] text-zinc-100"><StatusDot tone={i.tone} label="" className="mr-2 align-middle" />{i.title}</p>
            <p className="mt-0.5 text-[12px] leading-5 text-zinc-400">{i.detail}</p>
          </div>
          <div className="flex flex-wrap justify-end gap-2">
            {i.releaseClaimId && <ReleaseButton claimId={i.releaseClaimId} label="Release the hold" holderWord="this" ctx={ctx} done="Hold released. The next deploy may go." />}
            <button type="button" className="cockpit-btn cockpit-btn-quiet cockpit-btn-sm" onClick={() => onOpen(i.environmentId)}>Show lane</button>
          </div>
        </li>))}</ul>
    </div>
  );
}

/** Release with an inline second step for a hold (the run may still be going); no browser dialog. */
function ReleaseButton({ claimId, label, holderWord, ctx, done, confirm = true }: { claimId: string; label: string; holderWord: string; ctx: Ctx; done: string; confirm?: boolean }) {
  const [asking, setAsking] = useState(false);
  const run = () => { setAsking(false); void ctx.act(claimId, "/api/control/deploy-lanes/release", { claimId }, done); };
  if (ctx.pending === claimId) return <button type="button" className="cockpit-btn cockpit-btn-sm" disabled aria-busy="true">Releasing…</button>;
  if (asking) return (
    <span role="group" aria-label="Confirm release" className="flex max-w-md flex-wrap items-center justify-end gap-2 text-[12px] leading-5 text-zinc-300">
      <span>If {holderWord} deploy is still running, the next one may overlap it. Everyone subscribed gets a conflict alert.</span>
      <button type="button" className="cockpit-btn cockpit-btn-danger cockpit-btn-sm" onClick={run}>Release</button>
      <button type="button" className="cockpit-btn cockpit-btn-quiet cockpit-btn-sm" onClick={() => setAsking(false)}>Keep it</button>
    </span>
  );
  return <button type="button" className="cockpit-btn cockpit-btn-sm" disabled={ctx.pending !== null} onClick={() => (confirm ? setAsking(true) : run())}>{label}</button>;
}

function LaneRow({ env, ctx, expanded, onToggle }: { env: BoardEnvironment; ctx: Ctx; expanded: boolean; onToggle: () => void }) {
  const tone = laneTone(env);
  const panelId = `lane-${env.environmentId}`;
  return (
    <li className="py-4" id={`lane-row-${env.environmentId}`}>
      {/* Balance: every lane uses the same three columns (who it is, what is happening, the action), so rows line up and none trails off half empty. */}
      <div className="grid items-center gap-x-6 gap-y-2 lg:grid-cols-[minmax(0,17rem)_minmax(0,1fr)_auto]">
        <div className="min-w-0">
          <p className="flex flex-wrap items-center gap-2 text-sm text-zinc-100">{env.name}<span className="rounded-full bg-white/5 px-2 py-0.5 text-[12px] text-zinc-400">{env.tier}</span><StatusDot tone={tone} label={laneStatusWord(env)} /></p>
          <p className="mt-1 text-[12px] text-zinc-500">{laneModeWord(env)}{env.mode !== "off" && env.needsApproval ? " · GitHub runs wait for an approver on their turn" : ""}</p>
        </div>
        <div className="min-w-0">
          <LaneTrack env={env} />
          <p className="text-[13px] leading-5 text-zinc-300">{env.sentence}</p>
          <HoldGauge env={env} />
        </div>
        <button type="button" className="cockpit-btn cockpit-btn-sm" aria-expanded={expanded} aria-controls={panelId} onClick={onToggle}>{expanded ? "Close" : env.queue.length ? `Line (${env.queue.length}) and timeline` : "Timeline and settings"}</button>
      </div>
      {expanded && <div id={panelId} className="mt-4 grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <div>
          <h3 className="text-[13px] font-medium text-zinc-200">Line</h3>
          {!env.holder && env.queue.length === 0 && env.running.length === 0
            ? <p className="mt-2 text-[12px] text-zinc-400">Nobody holds {env.name} and nobody is waiting.</p>
            : <ol className="mt-2 space-y-2">
              {env.holders.map((h) => <LaneEntry key={h.claimId} entry={h} ctx={ctx} />)}
              {env.queue.map((q) => <LaneEntry key={q.claimId} entry={q} ctx={ctx} />)}
              {env.running.filter(() => env.overlap || !env.holders.some((h) => h.state === "active")).map((r) => <li key={r.executionId} className="flex items-center justify-between gap-3 rounded-lg border border-white/8 px-3 py-2"><span className="min-w-0 text-[12px] text-zinc-300"><span className="text-zinc-100">{r.actorLabel}</span> · {r.repositoryFullName}{r.ref ? `@${r.ref}` : ""} · V19 deploy running {r.minutes} min</span>{env.overlap && <StatusDot tone="failed" label="At the same time" />}</li>)}
            </ol>}
          {ctx.canManage && <LaneSettings env={env} ctx={ctx} />}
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
  const running = env.running.filter(() => env.overlap || !env.holders.some((h) => h.state === "active"));
  if (!env.holder && !env.queue.length && !running.length) return null;
  return (
    <span className="cockpit-lane-track" aria-hidden="true">
      {env.holders.map((h) => <span key={h.claimId} data-state={h.state === "active" ? "deploying" : "turn"} data-tip={`${who(h.actorLabel)} ${h.state === "active" ? "is deploying" : "has the turn for"} ${h.repositoryFullName} · ${h.minutes} min`}><b>{who(h.actorLabel)}</b>{repo(h.repositoryFullName)} · {h.minutes} min</span>)}
      {running.map((r) => <span key={r.executionId} data-state={env.overlap ? "overlap" : "deploying"} data-tip={`${who(r.actorLabel)} is deploying ${r.repositoryFullName} · ${r.minutes} min${env.overlap ? " · overlaps another deploy" : ""}`}><b>{who(r.actorLabel)}</b>{repo(r.repositoryFullName)} · {r.minutes} min</span>)}
      {env.queue.map((q) => <span key={q.claimId} data-state="waiting" data-tip={`${q.mine ? "You are" : `${who(q.actorLabel)} is`} number ${q.position} in line with ${q.repositoryFullName}`}><i>{q.position}</i><b>{q.mine ? "You" : who(q.actorLabel)}</b>{repo(q.repositoryFullName)}</span>)}
    </span>
  );
}

/** The holder's time against its limit: a V19 turn against 15 minutes to start, any other hold against the environment's limit. */
function HoldGauge({ env }: { env: BoardEnvironment }) {
  const g = holdGauge(env);
  if (!g) return null;
  const fill = g.tone === "failed" ? "bg-rose-400" : g.tone === "attention" ? "bg-amber-300" : "bg-sky-400";
  return (
    <div className="mt-2 flex items-center gap-3 text-[12px] text-zinc-400">
      <span role="meter" aria-label={`${env.name} hold`} aria-valuemin={0} aria-valuemax={g.limitMinutes} aria-valuenow={g.usedMinutes} aria-valuetext={g.words} className="block h-1.5 w-full max-w-60 overflow-hidden rounded-full bg-white/8">
        <span className={`block h-full rounded-full transition-[width] duration-[180ms] ${fill}`} style={{ width: `${Math.round(g.fraction * 100)}%` }} />
      </span>
      <span className="shrink-0 tabular-nums">{g.words}</span>
    </div>
  );
}

function LaneEntry({ entry, ctx }: { entry: LaneBoardEntry; ctx: Ctx }) {
  const label = releaseLabel(entry, ctx.canManage);
  const holding = entry.position === null;
  return (
    <li className={`flex items-center justify-between gap-3 rounded-lg border px-3 py-2 ${entry.mine ? "border-white/20" : "border-white/8"}`}>
      <span className="min-w-0 text-[12px] leading-5 text-zinc-300">
        <span className="mr-2 inline-block min-w-10 text-zinc-500">{entryPlace(entry)}</span>
        <span className="text-zinc-100">{entry.mine ? `${entry.actorLabel} (you)` : entry.actorLabel}</span> · {entry.repositoryFullName}{entry.ref ? `@${entry.ref}` : ""} · {entrySource(entry)} · {entryWait(entry)}
      </span>
      {label && <ReleaseButton claimId={entry.claimId} label={label} holderWord={entry.mine ? "your" : `${entry.actorLabel}'s`} ctx={ctx} confirm={holding}
        done={holding ? "Hold released. The next deploy may go." : entry.mine ? "You left the line." : "Removed from the line."} />}
    </li>
  );
}

function LaneSettings({ env, ctx }: { env: BoardEnvironment; ctx: Ctx }) {
  const key = `settings:${env.environmentId}`;
  const saving = ctx.pending === key;
  const [mode, setMode] = useState(env.mode);
  const [hold, setHold] = useState(env.maxHoldMinutes);
  const changed = mode !== env.mode || hold !== env.maxHoldMinutes;
  const holds = HOLD_CHOICES.includes(env.maxHoldMinutes) ? HOLD_CHOICES : [...HOLD_CHOICES, env.maxHoldMinutes].sort((a, b) => a - b);
  return (
    <form className="mt-4 rounded-xl border border-white/8 p-4" onSubmit={(e) => { e.preventDefault(); void ctx.act(key, "/api/control/deploy-lanes/settings", { environmentId: env.environmentId, mode, maxHoldMinutes: hold }, mode === "one_at_a_time" ? `${env.name} now runs one deploy at a time.` : mode === "one_per_repository" ? `${env.name} now runs one deploy at a time per repository.` : `${env.name} allows several deploys at once.`); }}>
      <fieldset>
        <legend className="text-[13px] font-medium text-zinc-200">Deploys to {env.name}</legend>
        <label className="mt-3 flex items-start gap-2 text-[12px] text-zinc-300"><input type="radio" name={`mode-${env.environmentId}`} checked={mode === "one_at_a_time"} onChange={() => setMode("one_at_a_time")} className="mt-0.5" /><span><span className="text-zinc-100">One at a time.</span> Others wait their turn in the order they asked; rollbacks go first in line. GitHub runs join the line when the V19 App is this environment&apos;s deployment protection rule.</span></label>
        <label className="mt-2 flex items-start gap-2 text-[12px] text-zinc-300"><input type="radio" name={`mode-${env.environmentId}`} checked={mode === "one_per_repository"} onChange={() => setMode("one_per_repository")} className="mt-0.5" /><span><span className="text-zinc-100">One at a time per repository.</span> Each repository gets its own line, so different services deploy side by side while two deploys of the same repository never overlap.</span></label>
        <label className="mt-2 flex items-start gap-2 text-[12px] text-zinc-300"><input type="radio" name={`mode-${env.environmentId}`} checked={mode === "off"} onChange={() => setMode("off")} className="mt-0.5" /><span><span className="text-zinc-100">Several at once.</span> V19 still shows who is deploying and raises a conflict when two V19 deploys run together.</span></label>
      </fieldset>
      <label className="mt-3 flex flex-wrap items-center gap-2 text-[12px] text-zinc-300">Longest a deploy may hold it
        <select value={hold} onChange={(e) => setHold(Number(e.target.value))} disabled={mode === "off"} className="rounded-md border border-white/10 bg-black px-2 py-1 text-[12px] text-zinc-100">{holds.map((m) => <option key={m} value={m}>{m < 60 ? `${m} min` : `${m / 60} h`}</option>)}</select>
      </label>
      <p className="mt-2 text-[12px] leading-5 text-zinc-500">After that, V19 lets the next deploy go and raises a conflict so someone checks the earlier one really finished. Every change is in the audit log.</p>
      <button type="submit" disabled={!changed || ctx.pending !== null} aria-busy={saving || undefined} className="cockpit-btn cockpit-btn-primary cockpit-btn-sm mt-3">{saving ? "Saving…" : "Save"}</button>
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
