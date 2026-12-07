/**
 * Who's deploying (Deployments → Runs → Who's deploying). Every environment with who holds it, who is
 * waiting and in what order, any V19 deploys running at once, and the environment's own timeline of who
 * did what, when. Owners and admins turn one deploy at a time on per environment and can release a stuck
 * hold. Same words as the cockpit board (lib/deployLanes/lanePresentation.ts). Refreshes every 10 seconds.
 */
import { useCallback, useEffect, useState } from "react";
import "./DeployLaneBoard.css";
import {
  boardSummary, entryPlace, entrySource, entryWait, HOLD_CHOICES, LANE_ERRORS, laneModeWord, laneStatusWord, laneTone, releaseLabel, timelineTime,
  type BoardEnvironment, type LaneBoardData, type LaneTimelineData,
} from "../../../lib/deployLanes/lanePresentation";
import type { LaneBoardEntry } from "../../../lib/deployLanes/laneKernel";
import { desktopClient } from "../lib/desktopClient";
import { humanError } from "../lib/errorMessages";

type State = { kind: "loading" } | { kind: "error"; error: string } | { kind: "ready"; data: LaneBoardData };
type Act = (run: () => Promise<{ ok: boolean; error?: string }>, done: string) => Promise<void>;

function Dot({ tone, label }: { tone: string; label: string }) {
  return <span className="dl-dot" data-tone={tone}><span aria-hidden="true" />{label}</span>;
}

export function DeployLaneBoard() {
  const [state, setState] = useState<State>({ kind: "loading" });
  const [open, setOpen] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const load = useCallback(async () => {
    const r = await desktopClient.deployLanes();
    setState((prev) => r.ok ? { kind: "ready", data: r.data } : prev.kind === "ready" ? prev : { kind: "error", error: r.error });
  }, []);
  useEffect(() => {
    void load();
    const timer = setInterval(() => { if (document.visibilityState === "visible") void load(); }, 10_000);
    return () => clearInterval(timer);
  }, [load]);
  const act: Act = async (run, done) => {
    setNotice(null);
    const r = await run();
    setNotice(r.ok ? done : LANE_ERRORS[r.error ?? ""] ?? humanError(r.error, "That didn't go through. Try again."));
    await load();
  };
  return (
    <section className="deploy-lanes" aria-labelledby="deploy-lanes-title">
      <div className="dl-head">
        <h2 id="deploy-lanes-title">Who's deploying</h2>
        {state.kind === "ready" && <p className="dl-sub">{boardSummary(state.data)}</p>}
      </div>
      <p className="dl-intro">With one deploy at a time on, everyone takes turns on that environment in the order they asked, across every repository: V19 deploys, and GitHub Actions runs once the V19 App is the environment's deployment protection rule. Rollbacks go first in line.</p>
      {notice && <p role="status" className="dl-notice">{notice}</p>}
      {state.kind === "loading" && <p className="dl-empty">Reading who is deploying…</p>}
      {state.kind === "error" && <p role="alert" className="dl-empty">{LANE_ERRORS[state.error] ?? humanError(state.error, LANE_ERRORS.deploy_lanes_unavailable)}</p>}
      {state.kind === "ready" && state.data.conflicts.length > 0 && (
        <div className="dl-conflicts" aria-label="Conflicts in the last 24 hours">
          <Dot tone="failed" label={`${state.data.conflicts.length} ${state.data.conflicts.length === 1 ? "conflict" : "conflicts"} in the last 24 hours`} />
          <ul>{state.data.conflicts.slice(0, 5).map((c) => <li key={c.id}><span className="dl-muted">{timelineTime(c.at, new Date())} · {c.environment} · </span>{c.detail}</li>)}</ul>
        </div>
      )}
      {state.kind === "ready" && (state.data.environments.length === 0
        ? <p className="dl-empty">No environments yet. Add them under Settings → Environments; each one gets its own lane here.</p>
        : <ul className="dl-rows">{state.data.environments.map((env) => <LaneRow key={env.environmentId} env={env} canManage={state.data.canManage} expanded={open === env.environmentId} onToggle={() => setOpen((o) => (o === env.environmentId ? null : env.environmentId))} act={act} />)}</ul>)}
    </section>
  );
}

function LaneRow({ env, canManage, expanded, onToggle, act }: { env: BoardEnvironment; canManage: boolean; expanded: boolean; onToggle: () => void; act: Act }) {
  const panelId = `dl-${env.environmentId}`;
  return (
    <li className="dl-row">
      <div className="dl-row-head">
        <div className="dl-row-main">
          <p className="dl-env">{env.name}<span className="dl-tier">{env.tier}</span><Dot tone={laneTone(env)} label={laneStatusWord(env)} /></p>
          <p className="dl-sentence">{env.sentence}</p>
          <p className="dl-mode">{laneModeWord(env)}{env.mode === "one_at_a_time" && env.needsApproval ? " · GitHub runs wait for an approver on their turn" : ""}</p>
        </div>
        <button type="button" className="btn-secondary btn-sm" aria-expanded={expanded} aria-controls={panelId} onClick={onToggle}>{expanded ? "Close" : env.queue.length ? `Line (${env.queue.length}) and timeline` : "Timeline and settings"}</button>
      </div>
      {expanded && <div id={panelId} className="dl-panel">
        <div>
          <h3>Line</h3>
          {!env.holder && env.queue.length === 0 && env.running.length === 0
            ? <p className="dl-muted">Nobody holds {env.name} and nobody is waiting.</p>
            : <ol className="dl-line">
              {env.holder && <LaneEntry entry={env.holder} canManage={canManage} act={act} />}
              {env.queue.map((q) => <LaneEntry key={q.claimId} entry={q} canManage={canManage} act={act} />)}
              {env.running.filter(() => !env.holder || env.holder.state !== "active" || env.running.length > 1).map((r) => <li key={r.executionId}><span><strong>{r.actorLabel}</strong> · {r.repositoryFullName}{r.ref ? `@${r.ref}` : ""} · V19 deploy running {r.minutes} min</span>{env.overlap && <Dot tone="failed" label="At the same time" />}</li>)}
            </ol>}
          {canManage && <LaneSettings env={env} act={act} />}
        </div>
        <LaneTimeline environmentId={env.environmentId} name={env.name} />
      </div>}
    </li>
  );
}

function LaneEntry({ entry, canManage, act }: { entry: LaneBoardEntry; canManage: boolean; act: Act }) {
  const label = releaseLabel(entry, canManage);
  return (
    <li>
      <span><span className="dl-place">{entryPlace(entry)}</span><strong>{entry.mine ? `${entry.actorLabel} (you)` : entry.actorLabel}</strong> · {entry.repositoryFullName}{entry.ref ? `@${entry.ref}` : ""} · {entrySource(entry)} · {entryWait(entry)}</span>
      {label && <button type="button" className="btn-secondary btn-sm" onClick={() => {
        if (entry.position === null && !window.confirm(`Release ${entry.actorLabel}'s hold? If that deploy is still running, the next one may overlap it. Everyone subscribed gets a conflict alert.`)) return;
        void act(() => desktopClient.releaseDeployLane(entry.claimId), entry.position === null ? "Hold released. The next deploy may go." : entry.mine ? "You left the line." : "Removed from the line.");
      }}>{label}</button>}
    </li>
  );
}

function LaneSettings({ env, act }: { env: BoardEnvironment; act: Act }) {
  const [mode, setMode] = useState(env.mode);
  const [hold, setHold] = useState(env.maxHoldMinutes);
  const changed = mode !== env.mode || hold !== env.maxHoldMinutes;
  const holds = HOLD_CHOICES.includes(env.maxHoldMinutes) ? HOLD_CHOICES : [...HOLD_CHOICES, env.maxHoldMinutes].sort((a, b) => a - b);
  return (
    <form className="dl-settings" onSubmit={(e) => { e.preventDefault(); void act(() => desktopClient.setDeployLane(env.environmentId, mode, hold), mode === "one_at_a_time" ? `${env.name} now runs one deploy at a time.` : `${env.name} allows several deploys at once.`); }}>
      <fieldset>
        <legend>Deploys to {env.name}</legend>
        <label><input type="radio" name={`dl-mode-${env.environmentId}`} checked={mode === "one_at_a_time"} onChange={() => setMode("one_at_a_time")} /><span><strong>One at a time.</strong> Others wait their turn in the order they asked; rollbacks go first in line. GitHub runs join the line when the V19 App is this environment's deployment protection rule.</span></label>
        <label><input type="radio" name={`dl-mode-${env.environmentId}`} checked={mode === "off"} onChange={() => setMode("off")} /><span><strong>Several at once.</strong> V19 still shows who is deploying and raises a conflict when two V19 deploys run together.</span></label>
      </fieldset>
      <label className="dl-hold">Longest a deploy may hold it
        <select value={hold} onChange={(e) => setHold(Number(e.target.value))} disabled={mode === "off"}>{holds.map((m) => <option key={m} value={m}>{m < 60 ? `${m} min` : `${m / 60} h`}</option>)}</select>
      </label>
      <p className="dl-muted">After that, V19 lets the next deploy go and raises a conflict so someone checks the earlier one really finished. Every change is in the audit log.</p>
      <button type="submit" disabled={!changed} className="btn-primary btn-sm">Save</button>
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
