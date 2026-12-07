import { useCallback, useEffect, useState } from "react";
import { formatDuration } from "../../../lib/ci/ciKernel";
import { ExternalLink } from "./Primitives";
import { desktopClient, type PipelineSpeedData, type PipelineSpeedStat } from "../lib/desktopClient";
import "./PipelineRunMap.css";
import { Notice } from "./Notice";
import { rememberRepository, rememberedRepository, repositoryChoiceNote } from "../lib/runsRepository";

/**
 * Pipeline speed: how long a team's GitHub Actions runs take from push to result over the last
 * 7 days, split into waiting to start and running, plus V19 approval waits. Shows the runner time
 * V19 can give back (runs a newer push had already replaced, repeat builds of the same commit) and
 * lets owners and admins cancel replaced runs that are still queued. Every number comes from
 * GitHub's own timestamps; nothing is estimated.
 */

const ERRORS: Record<string, string> = {
  github_not_connected: "Connect GitHub to measure your pipeline speed.",
  github_token_unavailable: "V19 could not get a GitHub token for this repository. Try again in a minute.",
  repository_not_in_workspace: "This repository is not connected to the workspace.",
  github_unavailable: "GitHub did not answer. Try again in a minute.",
  workspace_admin_required: "Only workspace owners and admins can cancel runs.",
  v19_cannot_control_runs: "The V19 GitHub App needs Actions write permission to cancel runs.",
};

/** Mirrors lib/pipelineRuns/pipelineSpeedWording.ts formatSpeedMinutes. */
export function minutes(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "–";
  if (value < 1) return `${Math.round(value * 60)}s`;
  if (value < 90) return `${value.toFixed(value < 10 ? 1 : 0)} min`;
  return `${Math.floor(value / 60)}h ${Math.round(value % 60)}m`;
}

/** Mirrors lib/pipelineRuns/pipelineSpeedWording.ts formatRunnerMinutes. */
export const runnerMinutes = (value: number) => `${Math.round(value).toLocaleString("en-US")} runner-min`;
// Same rules as lib/pipelineRuns/pipelineSpeedWording.ts (formatGiveBack): "a day" only when the
// measured runs cover a day or more; otherwise the total for the hours they cover.
export const spanHours = (hours: number) => (hours < 1 ? `${Math.max(1, Math.round(hours * 60))} min` : `${hours < 10 ? hours.toFixed(1) : Math.round(hours)} hours`);
export function giveBack(s: { recoverableRunnerMinutes?: number; recoverableRunnerMinutesPerDay: number; measuredSpanHours?: number | null }): string {
  const hours = s.measuredSpanHours;
  if (hours == null || hours >= 24 || s.recoverableRunnerMinutes == null) return `${runnerMinutes(s.recoverableRunnerMinutesPerDay)} a day`;
  return `${runnerMinutes(s.recoverableRunnerMinutes)} in the last ${spanHours(hours)}`;
}
const spanNote = (s: { measuredSpanHours?: number | null }) => (s.measuredSpanHours != null && s.measuredSpanHours < 24 ? `, covering the last ${spanHours(s.measuredSpanHours)}` : "");

const statLine = (s: PipelineSpeedStat | null) => (s ? `p90 ${minutes(s.p90)}` : "No finished runs yet");

export const CONCURRENCY_SNIPPET = `concurrency:
  group: \${{ github.workflow }}-\${{ github.ref }}
  cancel-in-progress: \${{ github.event_name == 'pull_request' }}`;

type State = { kind: "loading" } | { kind: "error"; error: string } | { kind: "ready"; data: PipelineSpeedData };

export function PipelineSpeedPanel({ onConnectGithub }: { onConnectGithub?: () => void }) {
  const [state, setState] = useState<State>({ kind: "loading" });
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback((repository?: string | null) => {
    setState({ kind: "loading" });
    Promise.resolve().then(() => desktopClient.pipelineSpeed(repository, repository ? null : rememberedRepository())).catch(() => ({ ok: false as const, error: "github_unavailable" }))
      .then(res => setState(res.ok ? { kind: "ready", data: res.data } : { kind: "error", error: res.error }));
  }, []);
  useEffect(() => { load(); }, [load]);

  const cancel = async (repository: string, count: number) => {
    if (!window.confirm(`Cancel ${count} replaced run${count === 1 ? "" : "s"} on GitHub? A newer run of the same workflow and branch is already queued or running for each one.`)) return;
    setBusy(true);
    setNotice(null);
    const res = await Promise.resolve().then(() => desktopClient.cancelSupersededRuns(repository)).catch(() => ({ ok: false as const, error: "github_unavailable" }));
    setBusy(false);
    setNotice(res.ok ? `Cancelled ${res.data.cancelled} run${res.data.cancelled === 1 ? "" : "s"}${res.data.skipped ? `; ${res.data.skipped} had already finished` : ""}.` : ERRORS[res.error] ?? "The runs could not be cancelled.");
    if (res.ok) load(repository);
  };

  const toggleAuto = async (repository: string, enabled: boolean) => {
    setBusy(true);
    setNotice(null);
    const res = await Promise.resolve().then(() => desktopClient.setPipelineAutoCancel(repository, enabled)).catch(() => ({ ok: false as const, error: "github_unavailable" }));
    setBusy(false);
    if (res.ok) setState(cur => cur.kind === "ready" ? { kind: "ready", data: { ...cur.data, autoCancel: res.data.enabled } } : cur);
    else setNotice(ERRORS[res.error] ?? "The setting could not be changed.");
  };

  const data = state.kind === "ready" ? state.data : null;
  const report = data?.report ?? null;
  const s = report?.summary;
  return (
    <section className="run-map" aria-label="Pipeline speed">
      <div className="run-map-head">
        <div>
          <h2>Pipeline speed · last 7 days</h2>
          <p>How long your GitHub Actions runs take from push to result, and how much of that is waiting.</p>
        </div>
        {data && data.repositories.length > 0 && (
          <div className="run-map-pickers">
            {data.repositories.length > 1
              ? <select aria-label="Repository" value={data.repository ?? ""} onChange={e => { rememberRepository(e.target.value); load(e.target.value); }}>
                  {data.repositories.map(r => <option key={r} value={r}>{r}</option>)}
                </select>
              : <span className="run-map-repo" aria-label="Repository">{data.repository}</span>}
          </div>
        )}
      </div>
      {data && data.repositories.length > 1 && repositoryChoiceNote(data.chosenBecause) && <p className="run-map-note">{repositoryChoiceNote(data.chosenBecause)}</p>}
      {state.kind === "loading" && <p className="run-map-note">Reading the last 7 days of runs from GitHub…</p>}
      {state.kind === "error" && (state.error === "github_not_connected"
        ? <p role="alert" className="run-map-note">{ERRORS[state.error]}{onConnectGithub ? <> <button type="button" className="link" onClick={onConnectGithub}>Connect GitHub</button></> : null}</p>
        : <Notice onRetry={() => load()}>{ERRORS[state.error] ?? "Pipeline speed could not be read."}</Notice>)}
      {data && !data.repositories.length && <p className="run-map-note">Connect a GitHub repository to see its pipeline speed.{onConnectGithub ? <> <button type="button" className="link" onClick={onConnectGithub}>Connect GitHub</button></> : null}</p>}
      {report && s && (
        <div className="run-map-body">
          <dl className="run-map-stats">
            <div><dt>Push to result</dt><dd>{minutes(s.toResult?.median)}</dd><dd className="sub">{statLine(s.toResult)}</dd></div>
            <div><dt>Waiting to start</dt><dd>{s.waitingShare !== null ? `${Math.round(s.waitingShare * 100)}% of run time` : "–"}</dd><dd className="sub">{s.waitingToStart ? `median ${minutes(s.waitingToStart.median)} · p90 ${minutes(s.waitingToStart.p90)}` : "No finished runs yet"}</dd></div>
            <div><dt>Running</dt><dd>{minutes(s.running?.median)}</dd><dd className="sub">{statLine(s.running)}</dd></div>
            <div><dt>Waiting on V19 approvals</dt><dd>{minutes(report.approvalWait?.median)}</dd><dd className="sub">{report.approvalWait ? `${report.approvalWait.count} decided` : "No decided approvals"}</dd></div>
          </dl>
          {report.v19Runner && (
            <div className="run-map-gate" aria-label="Tests on your V19 runner">
              <div>
                <p className="lead">Tests on your V19 runner: {formatDuration(report.v19Runner.toResultMs)} from push to result</p>
                <p className="sub">Median of {report.v19Runner.jobs} passing run{report.v19Runner.jobs === 1 ? "" : "s"}: {formatDuration(report.v19Runner.waitMs)} waiting for a runner, {formatDuration(report.v19Runner.runMs)} running.</p>
                <p className="sub">{report.v19Runner.paired ? `${report.v19Runner.paired.label} on the same ${report.v19Runner.paired.jobs} commit${report.v19Runner.paired.jobs === 1 ? "" : "s"} (${formatDuration(report.v19Runner.paired.v19Ms)} on V19).` : "GitHub's time for the same commits isn't in yet."}</p>
              </div>
            </div>
          )}
          <div className="run-map-gate run-map-saving">
            <div>
              <p className="lead">Runner time V19 can give back: {giveBack(s)}</p>
              <p className="sub">{s.superseded.runs} run{s.superseded.runs === 1 ? "" : "s"} still ran after a newer push replaced them ({runnerMinutes(s.superseded.runnerMinutes)}); {s.repeatBuilds.runs} repeat build{s.repeatBuilds.runs === 1 ? "" : "s"} of the same commit ({runnerMinutes(s.repeatBuilds.runnerMinutes)}). V19 promotes one build from staging to production instead of rebuilding.</p>
              <p className="sub">Saved by V19 this week: {report.cancelledByV19} replaced run{report.cancelledByV19 === 1 ? "" : "s"} cancelled.</p>
            </div>
            <div className="actions">
              {s.cancelCandidates.length > 0 && data?.repository
                ? <button type="button" className="btn-secondary" disabled={busy} onClick={() => cancel(data.repository!, s.cancelCandidates.length)}>{busy ? "Cancelling…" : `Cancel ${s.cancelCandidates.length} replaced run${s.cancelCandidates.length === 1 ? "" : "s"}`}</button>
                : <span className="sub">Nothing to cancel right now</span>}
            </div>
            <label className="run-map-auto">
              <input type="checkbox" checked={Boolean(data?.autoCancel)} disabled={busy || !data?.repository} onChange={e => data?.repository && void toggleAuto(data.repository, e.target.checked)} />
              <span>Cancel replaced runs automatically<span className="sub"> · as soon as GitHub reports the newer run; acts as you, owners and admins only</span></span>
            </label>
            {notice && <p role="status" className="sub">{notice}</p>}
          </div>
          {s.workflows.length > 0 && (
            <section className="run-map-detail" aria-label="Workflows">
              <header><h3>Workflows</h3><span className="sub">Median per run</span></header>
              <ul>{s.workflows.map(w => <li key={w.workflowName}><span className="title">{w.workflowName}</span><span className="sub">{w.runs} runs · waiting {minutes(w.waitingMedian)} · running {minutes(w.runningMedian)}</span><span className="time">{minutes(w.toResultMedian)}</span></li>)}</ul>
            </section>
          )}
          {(report.advice ?? []).length > 0 && (
            <section className="run-map-detail" aria-label="What to fix">
              <header><h3>What to fix</h3><span className="sub">From your workflow files and the runs above</span></header>
              <ol className="run-map-advice">
                {(report.advice ?? []).map(f => (
                  <li key={`${f.kind}:${f.workflowPath ?? f.workflowName}:${f.title}`}>
                    <p className="title">{f.title}</p>
                    <p className="sub">{f.measured}</p>
                    {(f.flakyTests ?? []).length > 0 && (
                      <ul className="mono" aria-label="Tests named in the failed attempts">
                        {(f.flakyTests ?? []).map(t => <li key={t.name}>{t.name} <span className="sub">· {t.failures}×</span></li>)}
                      </ul>
                    )}
                    <p>{f.fix}</p>
                    {f.snippet && (
                      <details>
                        <summary>Show the YAML{f.workflowPath ? ` for ${f.workflowPath}` : ""}</summary>
                        <pre className="mono"><code>{f.snippet}</code></pre>
                      </details>
                    )}
                    {f.workflowPath && data?.repository ? <ExternalLink href={`https://github.com/${data.repository}/blob/HEAD/${f.workflowPath}`}>Open {f.workflowPath} on GitHub</ExternalLink> : null}
                  </li>
                ))}
              </ol>
            </section>
          )}
          {!(report.advice ?? []).some(f => f.kind === "add_concurrency") && <details className="run-map-detail">
            <summary>Stop replaced runs in the workflow itself</summary>
            <p className="sub">Add this to each workflow: a newer push to a pull request cancels the older run, and the default branch keeps every run.</p>
            <pre className="mono"><code>{CONCURRENCY_SNIPPET}</code></pre>
          </details>}
          <p className="run-map-note">
            Measured from GitHub&apos;s timestamps for {s.runsMeasured} of {s.runsSeen} runs{spanNote(s)}{report.truncated ? " (older runs in the window were not read)" : ""}. Waiting to start covers a free runner and GitHub environment reviews. A default-branch run already in progress is never cancelled.
            {data?.repository ? <> <ExternalLink href={`https://github.com/${data.repository}/actions`}>Open Actions on GitHub</ExternalLink></> : null}
          </p>
        </div>
      )}
    </section>
  );
}
