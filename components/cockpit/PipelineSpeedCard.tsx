"use client";
import { useCallback, useEffect, useState } from "react";
import { formatDuration } from "@/lib/ci/ciKernel";
import type { PipelineSpeedReport } from "@/lib/pipelineRuns/pipelineSpeedReader";
import type { SpeedStat } from "@/lib/pipelineRuns/pipelineSpeed";
import { rememberRepository, rememberedRepository, repositoryChoiceNote } from "@/lib/pipelineRuns/repositoryMemory";
import type { RepositoryChoiceReason } from "@/lib/pipelineRuns/repositoryMemory";
import { CONCURRENCY_SNIPPET, formatGiveBack, formatRunnerMinutes as runnerMinutes, formatSpanNote, formatSpeedMinutes } from "@/lib/pipelineRuns/pipelineSpeedWording";

/**
 * Pipeline speed card for the cockpit. Push-to-result time of a repository's GitHub Actions runs
 * over the last 7 days, split into waiting to start and running, plus V19 approval waits, and the
 * runner time V19 can give back. Owners and admins can cancel runs a newer run already replaced.
 * Measured from GitHub's own timestamps; nothing is estimated.
 */

const ERRORS: Record<string, string> = {
  github_not_connected: "Connect GitHub to measure your pipeline speed.",
  github_token_unavailable: "V19 could not get a GitHub token for this repository. Try again in a minute.",
  repository_not_in_workspace: "This repository is not connected to the workspace.",
  github_unavailable: "GitHub did not answer. Try again in a minute.",
  workspace_admin_required: "Only workspace owners and admins can cancel runs.",
  v19_cannot_control_runs: "The V19 GitHub App needs Actions write permission to cancel runs.",
};

type Data = { repositories: string[]; repository: string | null; chosenBecause?: RepositoryChoiceReason | null; report: PipelineSpeedReport | null; autoCancel?: boolean };
type State = { kind: "loading" } | { kind: "error"; error: string } | { kind: "ready"; data: Data };

const m = formatSpeedMinutes;
const p90 = (s: SpeedStat | null) => (s ? `p90 ${m(s.p90)}` : "No finished runs yet");

function Stat({ label, value, note, part }: { label: string; value: string; note: string; part: "total" | "wait" | "run" | "approval" }) {
  return <div data-part={part}><dt>{label}</dt><dd>{value}</dd><dd>{note}</dd></div>;
}

export function PipelineSpeedCard({ canCancel }: { canCancel: boolean }) {
  const [state, setState] = useState<State>({ kind: "loading" });
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async (repository?: string) => {
    setState({ kind: "loading" });
    try {
      const preferred = repository ? null : rememberedRepository();
      const query = repository ? `?repository=${encodeURIComponent(repository)}` : preferred ? `?preferred=${encodeURIComponent(preferred)}` : "";
      const res = await fetch(`/api/control/pipeline-speed${query}`, { cache: "no-store" });
      const body = await res.json() as { ok: boolean; data?: Data; error?: string };
      setState(body.ok && body.data ? { kind: "ready", data: body.data } : { kind: "error", error: body.error ?? "github_unavailable" });
    } catch {
      setState({ kind: "error", error: "github_unavailable" });
    }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const cancel = async (repository: string, count: number) => {
    if (!window.confirm(`Cancel ${count} replaced run${count === 1 ? "" : "s"} on GitHub? A newer run of the same workflow and branch is already queued or running for each one.`)) return;
    setBusy(true);
    setNotice(null);
    try {
      const res = await fetch("/api/control/pipeline-speed/cancel-superseded", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ repository }) });
      const body = await res.json() as { ok: boolean; data?: { cancelled: number; skipped: number }; error?: string };
      if (body.ok && body.data) {
        setNotice(`Cancelled ${body.data.cancelled} run${body.data.cancelled === 1 ? "" : "s"}${body.data.skipped ? `; ${body.data.skipped} had already finished` : ""}.`);
        void load(repository);
      } else setNotice(ERRORS[body.error ?? ""] ?? "The runs could not be cancelled.");
    } catch {
      setNotice(ERRORS.github_unavailable);
    } finally {
      setBusy(false);
    }
  };

  const toggleAuto = async (repository: string, enabled: boolean) => {
    setBusy(true);
    setNotice(null);
    try {
      const res = await fetch("/api/control/pipeline-speed/auto-cancel", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ repository, enabled }) });
      const body = await res.json() as { ok: boolean; data?: { enabled: boolean }; error?: string };
      if (body.ok && body.data) { const on = body.data.enabled; setState((cur) => cur.kind === "ready" ? { kind: "ready", data: { ...cur.data, autoCancel: on } } : cur); }
      else setNotice(ERRORS[body.error ?? ""] ?? "The setting could not be changed.");
    } catch {
      setNotice(ERRORS.github_unavailable);
    } finally {
      setBusy(false);
    }
  };

  const data = state.kind === "ready" ? state.data : null;
  const report = data?.report ?? null;
  const s = report?.summary;
  return (
    <section aria-label="Pipeline speed" className="cockpit-card mb-6 mt-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-sm font-medium text-zinc-100">Pipeline speed · last 7 days</h2>
          <p className="mt-1 text-xs text-zinc-400">How long your GitHub Actions runs take from push to result, and how much of that is waiting.</p>
        </div>
        {data && data.repositories.length > 1 && (
          <select aria-label="Repository" className="min-h-9 rounded-md border border-white/10 bg-[#111] px-2 text-sm text-zinc-100" value={data.repository ?? ""} onChange={(e) => { rememberRepository(e.target.value); void load(e.target.value); }}>
            {data.repositories.map((r) => <option key={r} value={r}>{r}</option>)}
          </select>
        )}
        {data && data.repositories.length === 1 && <span aria-label="Repository" className="font-mono text-xs text-zinc-400">{data.repository}</span>}
      </div>
      {data && data.repositories.length > 1 && repositoryChoiceNote(data.chosenBecause) && <p className="mt-2 text-xs text-zinc-500">{repositoryChoiceNote(data.chosenBecause)}</p>}
      {state.kind === "loading" && <p role="status" className="cockpit-loading mt-3">Reading the last 7 days of runs from GitHub…</p>}
      {state.kind === "error" && <div role="alert" className="cockpit-notice mt-3"><p>{ERRORS[state.error] ?? "Pipeline speed could not be read."}</p><button type="button" className="cockpit-btn cockpit-btn-sm" onClick={() => void load()}>Try again</button></div>}
      {data && !data.repositories.length && <p className="mt-3 text-xs text-zinc-400">Connect a GitHub repository to see its pipeline speed.</p>}
      {report && s && (
        <div className="mt-4 grid gap-4">
          <dl className="cockpit-speed">
            {s.waitingToStart && s.running && <div className="cockpit-speed-bar" aria-hidden="true" data-tip={`Waiting to start ${m(s.waitingToStart.median)} · running ${m(s.running.median)}`}><i data-part="wait" style={{ flexGrow: Math.max(s.waitingToStart.median, 0.01) }} /><i data-part="run" style={{ flexGrow: Math.max(s.running.median, 0.01) }} /></div>}
            <Stat part="total" label="Push to result" value={m(s.toResult?.median)} note={p90(s.toResult)} />
            <Stat part="wait" label="Waiting to start" value={s.waitingShare !== null ? `${Math.round(s.waitingShare * 100)}% of run time` : "–"} note={s.waitingToStart ? `median ${m(s.waitingToStart.median)} · p90 ${m(s.waitingToStart.p90)}` : "No finished runs yet"} />
            <Stat part="run" label="Running" value={m(s.running?.median)} note={p90(s.running)} />
            <Stat part="approval" label="Waiting on V19 approvals" value={m(report.approvalWait?.median)} note={report.approvalWait ? `${report.approvalWait.count} decided` : "No decided approvals"} />
          </dl>
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-white/10 p-3">
            <div className="min-w-0 flex-1">
              <p className="text-sm font-medium text-zinc-100">Runner time V19 can give back: {formatGiveBack(s)}</p>
              <p className="mt-1 text-xs text-zinc-400">{s.superseded.runs} run{s.superseded.runs === 1 ? "" : "s"} still ran after a newer push replaced them ({runnerMinutes(s.superseded.runnerMinutes)}); {s.repeatBuilds.runs} repeat build{s.repeatBuilds.runs === 1 ? "" : "s"} of the same commit ({runnerMinutes(s.repeatBuilds.runnerMinutes)}). V19 promotes one build from staging to production instead of rebuilding.</p>
              <p className="mt-1 text-xs text-zinc-400">Saved by V19 this week: {report.cancelledByV19} replaced run{report.cancelledByV19 === 1 ? "" : "s"} cancelled.</p>
              <label className="mt-2 flex items-center gap-2 text-xs text-zinc-200">
                <input type="checkbox" checked={Boolean(data?.autoCancel)} disabled={busy || !canCancel || !data?.repository} onChange={(e) => data?.repository && void toggleAuto(data.repository, e.target.checked)} />
                <span>Cancel replaced runs automatically <span className="text-zinc-500">· as soon as GitHub reports the newer run; acts as you{canCancel ? "" : " (owners and admins can turn this on)"}</span></span>
              </label>
              {notice && <p role="status" className="mt-1 text-xs text-zinc-200">{notice}</p>}
            </div>
            {s.cancelCandidates.length > 0 && data?.repository
              ? (canCancel
                ? <button type="button" disabled={busy} onClick={() => void cancel(data.repository!, s.cancelCandidates.length)} className="cockpit-btn disabled:opacity-50">{busy ? "Cancelling…" : `Cancel ${s.cancelCandidates.length} replaced run${s.cancelCandidates.length === 1 ? "" : "s"}`}</button>
                : <span className="text-xs text-zinc-400">{s.cancelCandidates.length} replaced run{s.cancelCandidates.length === 1 ? "" : "s"} queued; an owner or admin can cancel</span>)
              : <span className="text-xs text-zinc-500">Nothing to cancel right now</span>}
          </div>
          {report.v19Runner && (
            <a href="/control/runners" aria-label="Tests on your V19 runner" className="block rounded-lg border border-white/10 p-3 hover:border-white/25">
              <p className="text-sm font-medium text-zinc-100">Tests on your V19 runner: {formatDuration(report.v19Runner.toResultMs)} from push to result</p>
              <p className="mt-1 text-xs text-zinc-400">Median of {report.v19Runner.jobs} passing run{report.v19Runner.jobs === 1 ? "" : "s"}: {formatDuration(report.v19Runner.waitMs)} waiting for a runner, {formatDuration(report.v19Runner.runMs)} running.</p>
              {report.v19Runner.paired
                ? <p className={`mt-1 text-xs ${report.v19Runner.paired.faster ? "text-emerald-300" : "text-zinc-300"}`}>{report.v19Runner.paired.label} on the same {report.v19Runner.paired.jobs} commit{report.v19Runner.paired.jobs === 1 ? "" : "s"} ({formatDuration(report.v19Runner.paired.v19Ms)} on V19).</p>
                : <p className="mt-1 text-xs text-zinc-500">GitHub&apos;s time for the same commits isn&apos;t in yet.</p>}
            </a>
          )}
          {s.workflows.length > 0 && (
            <table className="w-full text-left text-xs">
              <caption className="sr-only">Median time per run by workflow</caption>
              <thead className="text-zinc-400"><tr><th className="py-1 font-normal">Workflow</th><th className="py-1 font-normal">Runs</th><th className="py-1 font-normal">Waiting</th><th className="py-1 font-normal">Running</th><th className="py-1 font-normal">Push to result</th></tr></thead>
              <tbody className="text-zinc-200">{s.workflows.map((w) => <tr key={w.workflowName} className="border-t border-white/5"><td className="py-1.5 pr-2">{w.workflowName}</td><td className="tabular-nums">{w.runs}</td><td className="tabular-nums">{m(w.waitingMedian)}</td><td className="tabular-nums">{m(w.runningMedian)}</td><td className="tabular-nums">{m(w.toResultMedian)}</td></tr>)}</tbody>
            </table>
          )}
          {(report.advice ?? []).length > 0 && (
            <section aria-label="What to fix" className="grid gap-2">
              <h3 className="text-xs font-medium text-zinc-200">What to fix · from your workflow files and the runs above</h3>
              <ol className="grid gap-2">
                {report.advice.map((f) => (
                  <li key={`${f.kind}:${f.workflowPath ?? f.workflowName}:${f.title}`} className="rounded-lg border border-white/8 p-3">
                    <p className="text-sm text-zinc-100">{f.title}</p>
                    <p className="mt-1 text-xs text-zinc-400">{f.measured}</p>
                    {(f.flakyTests ?? []).length > 0 && (
                      <ul aria-label="Tests named in the failed attempts" className="mt-1 grid gap-0.5 font-mono text-[12px] text-zinc-300">
                        {f.flakyTests!.map((t) => <li key={t.name} className="break-all">{t.name} <span className="text-zinc-500">· {t.failures}×</span></li>)}
                      </ul>
                    )}
                    <p className="mt-1 text-xs text-zinc-300">{f.fix}</p>
                    {f.snippet && (
                      <details className="mt-2 text-xs text-zinc-400">
                        <summary className="cursor-pointer text-zinc-300">Show the YAML{f.workflowPath ? ` for ${f.workflowPath}` : ""}</summary>
                        <pre className="mt-2 overflow-x-auto rounded-md bg-black/40 p-3 font-mono text-[12px] text-zinc-200"><code>{f.snippet}</code></pre>
                      </details>
                    )}
                    {f.link && <a className="mt-2 inline-block text-xs text-zinc-300 underline underline-offset-2 hover:text-white" href={f.link.href}>{f.link.label}</a>}
                    {f.workflowPath && data?.repository && <a className="mt-2 inline-block text-xs text-zinc-300 underline underline-offset-2 hover:text-white" href={`https://github.com/${data.repository}/blob/HEAD/${f.workflowPath}`} target="_blank" rel="noreferrer">Open {f.workflowPath} on GitHub</a>}
                  </li>
                ))}
              </ol>
            </section>
          )}
          {!(report.advice ?? []).some((f) => f.kind === "add_concurrency") && <details className="text-xs text-zinc-400">
            <summary className="cursor-pointer text-zinc-300">Stop replaced runs in the workflow itself</summary>
            <p className="mt-2">Add this to each workflow: a newer push to a pull request cancels the older run, and the default branch keeps every run.</p>
            <pre className="mt-2 overflow-x-auto rounded-md bg-black/40 p-3 font-mono text-[12px] text-zinc-200"><code>{CONCURRENCY_SNIPPET}</code></pre>
          </details>}
          <p className="text-[12px] text-zinc-500">
            Measured from GitHub&apos;s timestamps for {s.runsMeasured} of {s.runsSeen} runs{formatSpanNote(s)}{report.truncated ? " (older runs in the window were not read)" : ""}. Waiting to start covers a free runner and GitHub environment reviews. A default-branch run already in progress is never cancelled.
          </p>
        </div>
      )}
    </section>
  );
}
