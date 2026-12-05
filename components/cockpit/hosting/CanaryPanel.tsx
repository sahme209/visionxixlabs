"use client";
/**
 * Gradual rollouts in the cockpit: the per-environment setting (Scaling tab) and the live comparison of a release
 * that is rolling out gradually against the live version, with Promote, Next step and Roll back.
 */
import { useEffect, useState } from "react";
import { fmtCount, fmtMs, fmtPct, Panel, type OpsAction } from "./OpsTabs";
import { shortSha, StatusPill, timeAgo, type Tone } from "./hostingUi";

export interface GradualRollout { steps: number[]; stepMinutes: number | null; autoRollback: boolean; describe: string }
interface VersionSummary { requests: number; errors: number; errorRate: number | null; p95Ms: number | null }
export interface CanaryView {
  state: "running" | "promoted" | "rolled_back" | string; steps: number[]; step: number; percent: number; stepMinutes: number | null; autoRollback: boolean;
  stepStartedAt: string | null; stepEndsAt: string | null; endedAt: string | null; endedBy: string | null;
  summary: { canary: VersionSummary; stable: VersionSummary; minutes: number; servedShare: number | null };
  minutes: Array<{ at: string; percent: number; canaryRequests: number; canaryErrors: number; canaryP95Ms: number | null; stableRequests: number; stableErrors: number; stableP95Ms: number | null }>;
}

export const CANARY_STATE: Record<string, { label: string; tone: Tone }> = {
  running: { label: "Rolling out gradually", tone: "busy" }, promoted: { label: "Rolled out to everyone", tone: "ok" }, rolled_back: { label: "Rolled back", tone: "bad" },
};

const PRESETS: Array<{ id: string; label: string; steps: number[] }> = [
  { id: "off", label: "Off: all traffic at once", steps: [] },
  { id: "10-50", label: "10% → 50% → 100%", steps: [10, 50] },
  { id: "5-25-50", label: "5% → 25% → 50% → 100%", steps: [5, 25, 50] },
  { id: "50", label: "50% → 100%", steps: [50] },
  { id: "custom", label: "Custom steps", steps: [] },
];

function useNow(everyMs: number) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), everyMs); return () => clearInterval(t); }, [everyMs]);
  return now;
}

function leftText(endsAt: string | null, now: number): string {
  if (!endsAt) return "moves on when someone presses Next step";
  const ms = Date.parse(endsAt) - now;
  if (ms <= 0) return "moving on now";
  const m = Math.ceil(ms / 60_000);
  return m >= 60 ? `next step in ${Math.floor(m / 60)} h ${m % 60} min` : `next step in ${m} min`;
}

/** The step ladder: each share as a stop, the current one highlighted, 100% at the end. */
export function CanaryLadder({ steps, step, state }: { steps: number[]; step: number; state: string }) {
  const stops = [...steps, 100];
  const at = state === "promoted" ? stops.length - 1 : step;
  return (
    <ol className="hosting-ladder" aria-label="Rollout steps">
      {stops.map((s, i) => (
        <li key={s} data-done={(i < at || (state === "promoted" && i === at)) || undefined} data-now={(state === "running" && i === at) || undefined} data-stopped={(state === "rolled_back" && i === at) || undefined}>
          <span className="hosting-mono">{s}%</span>
          {state === "running" && i === at && <span className="sr-only"> (now)</span>}
        </li>
      ))}
    </ol>
  );
}

function VersionColumn({ title, sha, v, worse }: { title: string; sha: string | null; v: VersionSummary; worse: { errors: boolean; p95: boolean } }) {
  return (
    <div className="hosting-raised p-3">
      <p className="hosting-eyebrow">{title}{sha ? <span className="hosting-mono normal-case tracking-normal text-zinc-300"> · {shortSha(sha)}</span> : null}</p>
      <dl className="mt-2 grid grid-cols-3 gap-2 text-sm">
        <div><dt className="text-xs text-zinc-400">Requests</dt><dd className="hosting-kpi text-lg">{fmtCount(v.requests)}</dd></div>
        <div><dt className="text-xs text-zinc-400">Server errors</dt><dd className={`hosting-kpi text-lg ${worse.errors ? "text-red-200" : ""}`}>{fmtPct(v.errorRate, 1)}</dd></div>
        <div><dt className="text-xs text-zinc-400">p95</dt><dd className={`hosting-kpi text-lg ${worse.p95 ? "text-amber-200" : ""}`}>{fmtMs(v.p95Ms)}</dd></div>
      </dl>
    </div>
  );
}

/**
 * A release in (or just out of) a gradual rollout. `onAct` calls the cockpit canary route; buttons show only while
 * it runs and the member may deploy.
 */
export function CanaryPanel({ envName, canary, liveSha, newSha, onAct, busy, compact = false }: {
  envName: string; canary: CanaryView; liveSha: string | null; newSha: string; busy: boolean; compact?: boolean;
  onAct?: (action: "promote" | "advance" | "rollback") => void;
}) {
  const now = useNow(15_000);
  const state = CANARY_STATE[canary.state] ?? { label: canary.state, tone: "idle" as Tone };
  const s = canary.summary;
  const errWorse = s.canary.errorRate !== null && s.stable.errorRate !== null && s.canary.errorRate > s.stable.errorRate && s.canary.errors > 0;
  const p95Worse = s.canary.p95Ms !== null && s.stable.p95Ms !== null && s.canary.p95Ms > s.stable.p95Ms * 1.2;
  const running = canary.state === "running";
  const lastStep = canary.step + 1 >= canary.steps.length;
  const ended = canary.state === "promoted" ? `Got all traffic ${timeAgo(canary.endedAt)}${canary.endedBy ? `, promoted by ${canary.endedBy}` : " on schedule"}.`
    : canary.state === "rolled_back" ? `Rolled back ${timeAgo(canary.endedAt)}${canary.endedBy ? ` by ${canary.endedBy}` : " automatically"}; all traffic went back to the live version.` : null;
  return (
    <Panel
      title={`${envName}: gradual rollout`}
      note={<span className="inline-flex flex-wrap items-center gap-2"><StatusPill label={running ? `${state.label}: ${canary.percent}% of traffic` : state.label} tone={state.tone} live={running} />{running && <span className="text-xs text-zinc-400">{leftText(canary.stepEndsAt, now)}</span>}</span>}
      actions={running && onAct ? (
        <div className="flex flex-wrap gap-1.5">
          {!lastStep && <button type="button" className="hosting-btn text-xs" disabled={busy} onClick={() => onAct("advance")}>Next step: {canary.steps[canary.step + 1]}%</button>}
          <button type="button" className="hosting-btn hosting-btn-primary text-xs" disabled={busy} onClick={() => onAct("promote")}>Promote to 100%</button>
          <button type="button" className="hosting-btn hosting-btn-danger text-xs" disabled={busy} onClick={() => onAct("rollback")}>Roll back</button>
        </div>
      ) : undefined}
    >
      <CanaryLadder steps={canary.steps} step={canary.step} state={canary.state} />
      {ended && <p className="mt-3 text-sm text-zinc-300">{ended}</p>}
      <div className="mt-4 grid gap-2 sm:grid-cols-2">
        <VersionColumn title="Live version" sha={liveSha} v={s.stable} worse={{ errors: false, p95: false }} />
        <VersionColumn title="New version" sha={newSha} v={s.canary} worse={{ errors: errWorse, p95: p95Worse }} />
      </div>
      {!compact && (
        <p className="mt-3 text-xs text-zinc-400">
          {s.minutes === 0 ? "The server reports each version's traffic every minute; the first numbers appear within a minute or two."
            : `Over ${s.minutes} minute${s.minutes === 1 ? "" : "s"}, the new version answered ${fmtPct(s.servedShare, 0)} of requests.`}{" "}
          {canary.autoRollback
            ? "V19 rolls it back on its own if its health check fails twice in a row, or once it has 30+ requests and clearly more server errors (at least 5, over twice the live rate and 1 point higher) or a p95 1.5× slower and 100 ms more."
            : "Automatic rollback is off for this environment; watch the numbers and roll back by hand if needed."}
        </p>
      )}
    </Panel>
  );
}

/** The per-environment setting on the Scaling tab. */
export function GradualRolloutCard({ envName, targetId, value, act, busy, canEdit }: { envName: string; targetId: string; value: GradualRollout; act: OpsAction; busy: boolean; canEdit: boolean }) {
  const initialPreset = PRESETS.find((p) => p.id !== "custom" && p.steps.join() === value.steps.join())?.id ?? "custom";
  const [preset, setPreset] = useState(initialPreset);
  const [custom, setCustom] = useState(value.steps.join(", "));
  const [timed, setTimed] = useState(value.stepMinutes !== null);
  const [minutes, setMinutes] = useState(String(value.stepMinutes ?? 15));
  const [auto, setAuto] = useState(value.autoRollback);
  const steps = preset === "custom" ? custom.split(/[\s,%→>]+/).filter(Boolean).map(Number) : PRESETS.find((p) => p.id === preset)!.steps;
  const customBad = preset === "custom" && (steps.length === 0 || steps.length > 4 || steps.some((n, i) => !Number.isInteger(n) || n < 1 || n > 99 || (i > 0 && n <= steps[i - 1])));
  const minutesBad = timed && !(Number.isInteger(Number(minutes)) && Number(minutes) >= 1 && Number(minutes) <= 1440);
  const on = steps.length > 0;
  const payload = { action: "gradual_rollout", targetId, steps, stepMinutes: on && timed ? Number(minutes) : null, autoRollback: auto };
  const changed = steps.join() !== value.steps.join() || (on && (payload.stepMinutes !== value.stepMinutes || auto !== value.autoRollback));
  return (
    <Panel title={`${envName}: gradual rollout`} note={value.describe}>
      <div className="flex flex-wrap items-end gap-4">
        <label className="hosting-field">New releases
          <select className="hosting-input w-64" value={preset} disabled={!canEdit} onChange={(e) => setPreset(e.target.value)}>{PRESETS.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}</select>
        </label>
        {preset === "custom" && (
          <label className="hosting-field">Shares before 100%, in order
            <input className="hosting-input hosting-mono w-40" value={custom} disabled={!canEdit} placeholder="10, 25, 50" aria-invalid={customBad || undefined} onChange={(e) => setCustom(e.target.value)} />
          </label>
        )}
        {on && (
          <fieldset className="hosting-field">
            <legend>Each step</legend>
            <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-2 whitespace-nowrap text-sm text-zinc-200">
              <label className="inline-flex items-center gap-1.5"><input type="radio" name={`pace-${targetId}`} checked={timed} disabled={!canEdit} onChange={() => setTimed(true)} />lasts</label>
              <input className="hosting-input mt-0 w-[4.5rem]" inputMode="numeric" value={minutes} disabled={!canEdit || !timed} aria-label="Minutes per step" aria-invalid={minutesBad || undefined} onChange={(e) => setMinutes(e.target.value)} /><span className="text-zinc-400">minutes</span>
              <label className="inline-flex items-center gap-1.5"><input type="radio" name={`pace-${targetId}`} checked={!timed} disabled={!canEdit} onChange={() => setTimed(false)} />until someone moves it on</label>
            </div>
          </fieldset>
        )}
        {on && <label className="inline-flex items-center gap-2 pb-2 text-sm text-zinc-200"><input type="checkbox" checked={auto} disabled={!canEdit} onChange={(e) => setAuto(e.target.checked)} />Roll back on its own when it&apos;s clearly worse</label>}
        {canEdit && <button type="button" className="hosting-btn hosting-btn-primary" disabled={busy || !changed || customBad || minutesBad}
          onClick={() => void act(payload, on ? `${envName}: the next release starts on ${steps[0]}% of traffic.` : `${envName}: new releases get all traffic at once again.`)}>Save</button>}
      </div>
      {customBad && <p className="mt-2 text-xs text-amber-200">Use up to 4 rising whole numbers between 1 and 99, like 10, 25, 50.</p>}
      <p className="mt-3 text-xs text-zinc-400">The new version starts beside the live one, with as many copies, and the server&apos;s proxy sends it that share of requests. Rollbacks, the first deploy and previews always switch all traffic at once. Applies from the next release; one already rolling out keeps its own steps.</p>
    </Panel>
  );
}
