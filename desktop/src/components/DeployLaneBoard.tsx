/**
 * Who's deploying (Deployments → Runs → Who's deploying). Every environment with who holds it, who is
 * waiting and in what order, any V19 deploys running at once, and the environment's own timeline of who
 * did what, when. Owners and admins turn one deploy at a time on per environment and can release a stuck
 * hold. Same words as the cockpit board (lib/deployLanes/lanePresentation.ts). Refreshes every 10 seconds.
 * What needs the viewer (their turn, two deploys at once, a hold about to run out, their place in line)
 * sits at the top, environments are ordered by urgency, each lane shows how much of its hold is used, and
 * the board says how fresh it is (lib/deployLanes/laneFocus.ts).
 */
import { useCallback, useEffect, useState } from "react";
import "./DeployLaneBoard.css";
import {
  boardSummary, entryPlace, entrySource, entryWait, HOLD_CHOICES, LANE_ERRORS, laneModeWord, laneStatusWord, laneTone, releaseLabel, timelineTime,
  type BoardEnvironment, type LaneBoardData, type LaneTimelineData,
} from "../../../lib/deployLanes/lanePresentation";
import { freshness, holdGauge, orderEnvironments, whatNeedsYou, type FocusItem } from "../../../lib/deployLanes/laneFocus";
import type { LaneBoardEntry } from "../../../lib/deployLanes/laneKernel";
import { desktopClient } from "../lib/desktopClient";
import { humanError } from "../lib/errorMessages";

type State = { kind: "loading" } | { kind: "error"; error: string } | { kind: "ready"; data: LaneBoardData };
/** Runs an action keyed by what it touches, so that button can say "Releasing…" until the board has reread. */
type Act = (key: string, run: () => Promise<{ ok: boolean; error?: string }>, done: string) => Promise<void>;
type Ctx = { canManage: boolean; act: Act; pending: string | null };

function Dot({ tone, label }: { tone: string; label: string }) {
  return <span className="dl-dot" data-tone={tone}><span aria-hidden="true" />{label}</span>;
}

export function DeployLaneBoard() {
  const [state, setState] = useState<State>({ kind: "loading" });
  const [open, setOpen] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, setPending] = useState<string | null>(null);
  const [lastOkAt, setLastOkAt] = useState<number | null>(null);
  const [failing, setFailing] = useState(false);
  const load = useCallback(async () => {
    const r = await desktopClient.deployLanes();
    if (r.ok) { setLastOkAt(Date.now()); setFailing(false); } else setFailing(true);
    setState((prev) => r.ok ? { kind: "ready", data: r.data } : prev.kind === "ready" ? prev : { kind: "error", error: r.error });
  }, []);
  useEffect(() => {
    void load();
    const timer = setInterval(() => { if (document.visibilityState === "visible") void load(); }, 10_000);
    return () => clearInterval(timer);
  }, [load]);
  useEffect(() => {
    if (!notice?.ok) return;
    const t = setTimeout(() => setNotice(null), 6_000);
    return () => clearTimeout(t);
  }, [notice]);
  const act: Act = async (key, run, done) => {
    setNotice(null);
    setPending(key);
    try {
      const r = await run();
      setNotice(r.ok ? { ok: true, text: done } : { ok: false, text: LANE_ERRORS[r.error ?? ""] ?? humanError(r.error, "That didn't go through. Try again.") });
      await load();
    } finally { setPending(null); }
  };
  const goTo = (environmentId: string) => {
    setOpen(environmentId);
    requestAnimationFrame(() => document.getElementById(`dl-row-${environmentId}`)?.scrollIntoView({ block: "nearest", behavior: "smooth" }));
  };
  const ready = state.kind === "ready" ? state.data : null;
  const focus = ready ? whatNeedsYou(ready) : [];
  const ctx: Ctx = { canManage: ready?.canManage ?? false, act, pending };
  return (
    <section className="deploy-lanes" aria-labelledby="deploy-lanes-title">
      <div className="dl-head">
        <h2 id="deploy-lanes-title">Who's deploying</h2>
        {ready && <p className="dl-sub">{boardSummary(ready)}</p>}
        {state.kind !== "loading" && <Freshness lastOkAt={lastOkAt} failing={failing} />}
      </div>
      {notice && <p role={notice.ok ? "status" : "alert"} className="dl-notice" data-ok={notice.ok}>{notice.text}</p>}
      {focus.length > 0 && <NeedsYou items={focus} ctx={ctx} onOpen={goTo} />}
      {state.kind === "loading" && <p className="dl-empty">Reading who is deploying…</p>}
      {state.kind === "error" && <p role="alert" className="dl-empty">{LANE_ERRORS[state.error] ?? humanError(state.error, LANE_ERRORS.deploy_lanes_unavailable)}</p>}
      {ready && ready.conflicts.length > 0 && (
        <details className="dl-conflicts">
          <summary><Dot tone="failed" label={`${ready.conflicts.length} ${ready.conflicts.length === 1 ? "conflict" : "conflicts"} in the last 24 hours`} /></summary>
          <ul>{ready.conflicts.slice(0, 5).map((c) => <li key={c.id}><span className="dl-muted">{timelineTime(c.at, new Date())} · {c.environment} · </span>{c.detail}</li>)}</ul>
        </details>
      )}
      {ready && (ready.environments.length === 0
        ? <p className="dl-empty">No environments yet. Add them under Settings → Environments; each one gets its own lane here.</p>
        : <ul className="dl-rows">{orderEnvironments(ready.environments).map((env) => <LaneRow key={env.environmentId} env={env} ctx={ctx} expanded={open === env.environmentId} onToggle={() => setOpen((o) => (o === env.environmentId ? null : env.environmentId))} />)}</ul>)}
      <p className="dl-intro">With one deploy at a time on, everyone takes turns on that environment in the order they asked, across every repository: V19 deploys, GitHub Actions runs once the V19 App is the environment's deployment protection rule, and Azure DevOps, GitLab, Harness and Octopus runs that V19 gates. Rollbacks go first in line.</p>
    </section>
  );
}

/** "Live · updated 4 s ago", ticking on its own so the rest of the board does not redraw every second. */
function Freshness({ lastOkAt, failing }: { lastOkAt: number | null; failing: boolean }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1_000); return () => clearInterval(t); }, []);
  const f = freshness(lastOkAt, now, failing);
  return <p className="dl-fresh" data-stale={f.stale} role={f.stale ? "alert" : undefined}><span aria-hidden="true" />{f.words}</p>;
}

function NeedsYou({ items, ctx, onOpen }: { items: FocusItem[]; ctx: Ctx; onOpen: (environmentId: string) => void }) {
  return (
    <div className="dl-focus" aria-label="Needs you">
      <p className="dl-focus-title">Needs you</p>
      <ul>{items.map((i) => (
        <li key={i.id} data-tone={i.tone}>
          <span className="dl-focus-mark" aria-hidden="true" />
          <div className="dl-focus-text"><strong>{i.title}</strong><span>{i.detail}</span></div>
          <div className="dl-focus-actions">
            {i.releaseClaimId && <ReleaseButton claimId={i.releaseClaimId} label="Release the hold" holderWord="this" ctx={ctx} done="Hold released. The next deploy may go." />}
            <button type="button" className="btn-secondary btn-sm btn-quiet" onClick={() => onOpen(i.environmentId)}>Show lane</button>
          </div>
        </li>))}</ul>
    </div>
  );
}

/** Release with an inline second step for a hold (the run may still be going); no browser dialog. */
function ReleaseButton({ claimId, label, holderWord, ctx, done, confirm = true }: { claimId: string; label: string; holderWord: string; ctx: Ctx; done: string; confirm?: boolean }) {
  const [asking, setAsking] = useState(false);
  const busy = ctx.pending === claimId;
  const run = () => { setAsking(false); void ctx.act(claimId, () => desktopClient.releaseDeployLane(claimId), done); };
  if (busy) return <button type="button" className="btn-secondary btn-sm" disabled aria-busy="true">Releasing…</button>;
  if (asking) return (
    <span className="dl-confirm" role="group" aria-label="Confirm release">
      <span>If {holderWord} deploy is still running, the next one may overlap it. Everyone subscribed gets a conflict alert.</span>
      <button type="button" className="btn-secondary btn-danger btn-sm" onClick={run}>Release</button>
      <button type="button" className="btn-secondary btn-sm btn-quiet" onClick={() => setAsking(false)}>Keep it</button>
    </span>
  );
  return <button type="button" className="btn-secondary btn-sm" disabled={ctx.pending !== null} onClick={() => (confirm ? setAsking(true) : run())}>{label}</button>;
}

/** The lane at a glance: the holder's time against its limit, then who is behind them. */
function LaneTrack({ env }: { env: BoardEnvironment }) {
  if (env.mode === "off" || (!env.holder && env.queue.length === 0)) return null;
  const shown = env.queue.slice(0, 4);
  return (
    <div className="dl-track">
      {env.holders.map((h) => {
        const gauge = holdGauge({ ...env, holder: h, holders: [h] });
        if (!gauge) return null;
        return (
          <div key={h.claimId} className="dl-gauge" data-tone={gauge.tone}>
            <span className="dl-gauge-who">{h.mine ? "You" : h.actorLabel}{env.mode === "one_per_repository" ? ` · ${h.repositoryFullName.split("/").pop()}` : ""}</span>
            <span className="dl-gauge-bar" role="meter" aria-label={`${env.name} hold${env.mode === "one_per_repository" ? ` for ${h.repositoryFullName}` : ""}`} aria-valuemin={0} aria-valuemax={gauge.limitMinutes} aria-valuenow={gauge.usedMinutes} aria-valuetext={gauge.words}><span style={{ width: `${Math.round(gauge.fraction * 100)}%` }} /></span>
            <span className="dl-gauge-words">{gauge.words}</span>
          </div>
        );
      })}
      {shown.length > 0 && (
        <ol className="dl-next" aria-label={`Waiting for ${env.name}`}>
          <li className="dl-next-label">Next</li>
          {shown.map((q) => <li key={q.claimId} data-mine={q.mine}>{q.isRollback ? "↺ " : ""}{q.mine ? "You" : q.actorLabel}</li>)}
          {env.queue.length > shown.length && <li className="dl-next-more">+{env.queue.length - shown.length}</li>}
        </ol>
      )}
    </div>
  );
}

function LaneRow({ env, ctx, expanded, onToggle }: { env: BoardEnvironment; ctx: Ctx; expanded: boolean; onToggle: () => void }) {
  const panelId = `dl-${env.environmentId}`;
  return (
    <li className="dl-row" id={`dl-row-${env.environmentId}`} data-urgent={env.overlap || undefined}>
      <div className="dl-row-head">
        <div className="dl-row-main">
          <p className="dl-env">{env.name}<span className="dl-tier">{env.tier}</span><Dot tone={laneTone(env)} label={laneStatusWord(env)} /></p>
          <p className="dl-sentence">{env.sentence}</p>
          <LaneTrack env={env} />
          <p className="dl-mode">{laneModeWord(env)}{env.mode !== "off" && env.needsApproval ? " · GitHub runs wait for an approver on their turn" : ""}</p>
        </div>
        <button type="button" className="btn-secondary btn-sm" aria-expanded={expanded} aria-controls={panelId} onClick={onToggle}>{expanded ? "Close" : env.queue.length ? `Line (${env.queue.length}) and timeline` : "Timeline and settings"}</button>
      </div>
      {expanded && <div id={panelId} className="dl-panel">
        <div>
          <h3>Line</h3>
          {!env.holder && env.queue.length === 0 && env.running.length === 0
            ? <p className="dl-muted">Nobody holds {env.name} and nobody is waiting.</p>
            : <ol className="dl-line">
              {env.holders.map((h) => <LaneEntry key={h.claimId} entry={h} ctx={ctx} />)}
              {env.queue.map((q) => <LaneEntry key={q.claimId} entry={q} ctx={ctx} />)}
              {env.running.filter(() => env.overlap || !env.holders.some((h) => h.state === "active")).map((r) => <li key={r.executionId}><span><strong>{r.actorLabel}</strong> · {r.repositoryFullName}{r.ref ? `@${r.ref}` : ""} · V19 deploy running {r.minutes} min</span>{env.overlap && <Dot tone="failed" label="At the same time" />}</li>)}
            </ol>}
          {ctx.canManage && <LaneSettings env={env} ctx={ctx} />}
        </div>
        <LaneTimeline environmentId={env.environmentId} name={env.name} />
      </div>}
    </li>
  );
}

function LaneEntry({ entry, ctx }: { entry: LaneBoardEntry; ctx: Ctx }) {
  const label = releaseLabel(entry, ctx.canManage);
  const holding = entry.position === null;
  return (
    <li data-mine={entry.mine || undefined}>
      <span><span className="dl-place">{entryPlace(entry)}</span><strong>{entry.mine ? `${entry.actorLabel} (you)` : entry.actorLabel}</strong> · {entry.repositoryFullName}{entry.ref ? `@${entry.ref}` : ""} · {entrySource(entry)} · {entryWait(entry)}</span>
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
    <form className="dl-settings" onSubmit={(e) => { e.preventDefault(); void ctx.act(key, () => desktopClient.setDeployLane(env.environmentId, mode, hold), mode === "one_at_a_time" ? `${env.name} now runs one deploy at a time.` : mode === "one_per_repository" ? `${env.name} now runs one deploy at a time per repository.` : `${env.name} allows several deploys at once.`); }}>
      <fieldset>
        <legend>Deploys to {env.name}</legend>
        <label><input type="radio" name={`dl-mode-${env.environmentId}`} checked={mode === "one_at_a_time"} onChange={() => setMode("one_at_a_time")} /><span><strong>One at a time.</strong> Others wait their turn in the order they asked; rollbacks go first in line. GitHub runs join the line when the V19 App is this environment's deployment protection rule.</span></label>
        <label><input type="radio" name={`dl-mode-${env.environmentId}`} checked={mode === "one_per_repository"} onChange={() => setMode("one_per_repository")} /><span><strong>One at a time per repository.</strong> Each repository gets its own line, so different services deploy side by side while two deploys of the same repository never overlap.</span></label>
        <label><input type="radio" name={`dl-mode-${env.environmentId}`} checked={mode === "off"} onChange={() => setMode("off")} /><span><strong>Several at once.</strong> V19 still shows who is deploying and raises a conflict when two V19 deploys run together.</span></label>
      </fieldset>
      <label className="dl-hold">Longest a deploy may hold it
        <select value={hold} onChange={(e) => setHold(Number(e.target.value))} disabled={mode === "off"}>{holds.map((m) => <option key={m} value={m}>{m < 60 ? `${m} min` : `${m / 60} h`}</option>)}</select>
      </label>
      <p className="dl-muted">After that, V19 lets the next deploy go and raises a conflict so someone checks the earlier one really finished. Every change is in the audit log.</p>
      <button type="submit" disabled={!changed || ctx.pending !== null} aria-busy={saving || undefined} className="btn-primary btn-sm">{saving ? "Saving…" : "Save"}</button>
    </form>
  );
}

function LaneTimeline({ environmentId, name }: { environmentId: string; name: string }) {
  const [days, setDays] = useState(7);
  const [data, setData] = useState<LaneTimelineData | null | "error">(null);
  useEffect(() => {
    let live = true;
    setData(null);
    void desktopClient.deployLaneTimeline(environmentId, days).then((r) => { if (live) setData(r.ok ? r.data : "error"); });
    return () => { live = false; };
  }, [environmentId, days]);
  const now = new Date();
  return (
    <div>
      <div className="dl-timeline-head">
        <h3>Who did what, when</h3>
        <div role="group" aria-label="Timeline range" className="dl-range">{[1, 7, 30].map((d) => <button key={d} type="button" aria-pressed={days === d} onClick={() => setDays(d)}>{d === 1 ? "24 h" : `${d} days`}</button>)}</div>
      </div>
      {data === null && <p className="dl-muted">Reading the timeline…</p>}
      {data === "error" && <p role="alert" className="dl-muted">The timeline could not be read. Try again in a moment.</p>}
      {data && data !== "error" && (data.entries.length === 0
        ? <p className="dl-muted">Nothing happened on {name} in this period.</p>
        : <ol className="dl-timeline">{data.entries.map((e) => (
          <li key={e.id} data-tone={e.tone}>
            <time dateTime={e.at} title={new Date(e.at).toString()}>{timelineTime(e.at, now)}</time>
            <span><strong>{e.who}</strong> · {e.what}{e.link && <> · <a href={e.link} target="_blank" rel="noreferrer">run</a></>}</span>
          </li>))}</ol>)}
    </div>
  );
}
