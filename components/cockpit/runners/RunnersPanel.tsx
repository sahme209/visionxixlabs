"use client";

import Link from "next/link";
import { useCallback, useEffect, useState, type CSSProperties } from "react";
import { CI_MAX_ATTEMPTS, CI_SUPERSEDED_REASON, ciReasonLabel, formatDuration, speedComparison, waitAndRun, waitAndRunLabel } from "@/lib/ci/ciKernel";
import { runnerDeployReasonLabel } from "@/lib/runnerDeploy/runnerDeployKernel";
import { flakyRepoLine, type FlakyReport } from "@/lib/ci/flakyReport";
import { jobsNeedingLook, readAtLabel } from "@/lib/ci/jobAttention";

type Server = { id: string; name: string; health: string; facts: { architecture?: string; memoryMb?: number }; ciEnabled: boolean; ciCpus: number; ciMemoryMb: number; ciScope?: "all" | "newest_main"; agentRunsEnabled?: boolean };
type AgentRun = { id: string; repository: string; branch: string; commitSha: string; status: string; reason: string | null; createdAt: string; finishedAt: string | null; durationMs: number | null; commands: string[] };
type Job = { id: string; owner: string; name: string; commitSha: string; ref: string; prNumber: number | null; event: string; status: string; createdAt: string; claimedAt: string | null; finishedAt: string | null; durationMs: number | null; reason: string | null; statusPosted: string | null; githubDurationMs: number | null; githubWorkflow: string | null; attempt?: number; flaky?: { label: string; failedStep: string | null } | null };
/** flakyReport: null when the server couldn't read it (said so), undefined from an older server (left out). */
type Deploy = { id: string; executionId: string; repository: string; commitSha: string; status: string; reason: string | null; failedStep: string | null; rollbackOf: string | null; skippedVariables: string[]; createdAt: string; finishedAt: string | null; durationMs: number | null; steps: Array<{ name: string; status: string }> };
type Data = { canManage: boolean; canCancel: boolean; servers: Server[]; jobs: Job[]; agentRuns?: AgentRun[]; deploys?: Deploy[] | null; flakyReport?: FlakyReport | null };

const STATUS: Record<string, { label: string; className: string; tone: "ok" | "bad" | "live" | "neutral" }> = {
  queued: { label: "Queued", className: "text-zinc-300", tone: "neutral" },
  running: { label: "Running", className: "text-sky-300", tone: "live" },
  succeeded: { label: "Passed", className: "text-emerald-300", tone: "ok" },
  failed: { label: "Failed", className: "text-rose-300", tone: "bad" },
  timed_out: { label: "Timed out", className: "text-rose-300", tone: "bad" },
  cancelled: { label: "Cancelled", className: "text-zinc-400", tone: "neutral" },
};
const ERRORS: Record<string, string> = {
  workspace_admin_required: "Only owners and admins switch servers on for test jobs.",
  forbidden_role: "Your role can't cancel test jobs.",
  invalid_payload: "Use 1 to 64 CPUs and 2,048 to 262,144 MB of memory.",
  job_finished: "That job has already finished.",
  job_not_finished: "That job hasn't finished yet.",
  job_passed: "Those tests already passed on this commit.",
  job_superseded: "A newer commit replaced this one. Its tests are the ones that count.",
  pipeline_invalid: "The commit's .v19/ci.json is invalid. Fix it in a new commit; running again won't help.",
  test_jobs_required: "Switch the server on for test jobs first. Agent runs use the same locked-down container.",
  attempt_limit: `This commit has been tested ${CI_MAX_ATTEMPTS} times. Fix the test or push a new commit; another try won't tell you more.`,
  no_runner: "No server takes this job: none has test jobs switched on, or they only test the newest commit on main.",
};

function RunnerRow({ server, canManage, onSaved }: { server: Server; canManage: boolean; onSaved: (message?: string) => void }) {
  const [cpus, setCpus] = useState(server.ciCpus);
  const [memoryMb, setMemoryMb] = useState(server.ciMemoryMb);
  const [scope, setScope] = useState<"all" | "newest_main">(server.ciScope ?? "all");
  const [busy, setBusy] = useState(false);
  async function save(enabled: boolean) {
    setBusy(true);
    const res = await fetch("/api/control/runners", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "set_ci", serverId: server.id, enabled, cpus, memoryMb, scope }) }).catch(() => null);
    const body = res ? await res.json().catch(() => null) as { ok?: boolean; error?: string } | null : null;
    setBusy(false);
    onSaved(res?.ok && body?.ok ? undefined : ERRORS[body?.error ?? ""] ?? "The runner setting couldn't be saved. Try again.");
  }
  async function saveAgentRuns(enabled: boolean) {
    setBusy(true);
    const res = await fetch("/api/control/runners", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "set_agent_runs", serverId: server.id, enabled }) }).catch(() => null);
    const body = res ? await res.json().catch(() => null) as { ok?: boolean; error?: string } | null : null;
    setBusy(false);
    onSaved(res?.ok && body?.ok ? undefined : ERRORS[body?.error ?? ""] ?? "The Agent runs setting couldn't be saved. Try again.");
  }
  return (
    <li className="flex flex-wrap items-end justify-between gap-3 border-t border-white/5 px-4 py-3 first:border-t-0">
      <div className="min-w-0">
        <p className="text-sm text-zinc-100"><span className="cockpit-state-dot" data-tone={server.health === "online" ? (server.ciEnabled ? "green" : undefined) : "amber"} aria-hidden="true" />{server.name}</p>
        <p className="text-xs text-zinc-400">{server.health === "online" ? "Online" : server.health === "waiting_for_agent" ? "Waiting for its agent" : "Offline"}{server.facts.architecture ? ` · ${server.facts.architecture}` : ""}{server.facts.memoryMb ? ` · ${Math.round(server.facts.memoryMb / 1024)} GB` : ""} · {server.ciEnabled ? (server.ciScope === "newest_main" ? "Tests the newest commit on the main branch" : "Runs test jobs") : "Doesn't run test jobs"}</p>
      </div>
      {canManage && (
        <div className="flex flex-wrap items-end gap-2">
          <label className="text-xs text-zinc-400">CPUs<input type="number" min={1} max={64} value={cpus} onChange={(e) => setCpus(Number(e.target.value))} className="cockpit-runner-input mt-1 block w-20" /></label>
          <label className="text-xs text-zinc-400">Memory (MB)<input type="number" min={2048} max={262144} step={1024} value={memoryMb} onChange={(e) => setMemoryMb(Number(e.target.value))} className="cockpit-runner-input mt-1 block w-28" /></label>
          <label className="text-xs text-zinc-400">Tests
            <select value={scope} onChange={(e) => setScope(e.target.value === "newest_main" ? "newest_main" : "all")} title="Choose the second option for a machine that is rented by the hour and starts on demand: it tests the main branch only, and when several commits wait it tests the newest." className="mt-1 block">
              <option value="all">Pull requests and the main branch</option>
              <option value="newest_main">Newest commit on the main branch only</option>
            </select>
          </label>
          <button type="button" disabled={busy} onClick={() => void save(true)} className={`cockpit-btn ${server.ciEnabled ? "" : "cockpit-btn-primary "}disabled:opacity-50`}>{server.ciEnabled ? "Save" : "Run test jobs here"}</button>
          {server.ciEnabled && <button type="button" disabled={busy} onClick={() => void save(false)} className="cockpit-btn disabled:opacity-50">Stop running test jobs</button>}
          {server.ciEnabled && <button type="button" disabled={busy} aria-pressed={server.agentRunsEnabled === true} onClick={() => void saveAgentRuns(!server.agentRunsEnabled)} title="The V19 Agent can run install, test and build commands here on its own v19/ branches, in the same locked-down container as test jobs, with no secrets." className="cockpit-btn disabled:opacity-50">{server.agentRunsEnabled ? "Stop Agent runs" : "Allow Agent runs"}</button>}
        </div>
      )}
    </li>
  );
}

/** V19 Runner: which servers run test jobs, and every job with its time next to GitHub's for the same commit. */
export function RunnersPanel() {
  const [data, setData] = useState<Data | null>(null);
  const [failed, setFailed] = useState(false);
  const [message, setMessage] = useState<string>();
  const [done, setDone] = useState<string>();
  const [busy, setBusy] = useState<string>();
  const [readAt, setReadAt] = useState<number>();
  const load = useCallback(async () => {
    const res = await fetch("/api/control/runners", { cache: "no-store" }).catch(() => null);
    const body = res ? await res.json().catch(() => null) as { ok?: boolean; data?: Data } | null : null;
    if (res?.ok && body?.ok && body.data) { setData(body.data); setFailed(false); setReadAt(Date.now()); } else setFailed(true);
  }, []);
  useEffect(() => {
    void load();
    // Every 10 seconds while the tab is in view, and at once when it comes back.
    const t = setInterval(() => { if (!document.hidden) void load(); }, 10_000);
    const back = () => void load();
    window.addEventListener("focus", back);
    return () => { clearInterval(t); window.removeEventListener("focus", back); };
  }, [load]);

  async function rerun(jobId: string) {
    setBusy(jobId); setDone(undefined); setMessage(undefined);
    const res = await fetch("/api/control/runners", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "rerun", jobId }) }).catch(() => null);
    const body = res ? await res.json().catch(() => null) as { ok?: boolean; error?: string } | null : null;
    const ok = res?.ok && body?.ok;
    setMessage(ok ? undefined : (body?.error === "forbidden_role" ? "Your role can't run test jobs again." : ERRORS[body?.error ?? ""]) ?? "The job couldn't be queued again. Try again.");
    setDone(ok ? "Queued again. It starts as soon as a server is free." : undefined);
    await load();
    setBusy(undefined);
  }

  async function cancel(jobId: string) {
    setBusy(jobId); setDone(undefined); setMessage(undefined);
    const res = await fetch("/api/control/runners", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "cancel", jobId }) }).catch(() => null);
    const body = res ? await res.json().catch(() => null) as { ok?: boolean; error?: string } | null : null;
    const ok = res?.ok && body?.ok;
    setMessage(ok ? undefined : ERRORS[body?.error ?? ""] ?? "The job couldn't be cancelled. Try again.");
    setDone(ok ? "Cancelled." : undefined);
    await load();
    setBusy(undefined);
  }

  // A confirmation is feedback for the click, not a lasting state.
  useEffect(() => { if (!done) return; const t = setTimeout(() => setDone(undefined), 6_000); return () => clearTimeout(t); }, [done]);

  const rerunButton = (jobId: string, primary = false) => (
    <button type="button" onClick={() => void rerun(jobId)} disabled={busy === jobId} aria-busy={busy === jobId} className={`cockpit-btn cockpit-btn-sm${primary ? " cockpit-btn-primary" : ""}`}>{busy === jobId ? "Queuing…" : "Run again"}</button>
  );

  async function cancelAgentRun(runId: string) {
    const res = await fetch("/api/control/runners", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "cancel_agent_run", runId }) }).catch(() => null);
    const body = res ? await res.json().catch(() => null) as { ok?: boolean; error?: string } | null : null;
    setMessage(res?.ok && body?.ok ? undefined : (body?.error === "job_finished" ? "That run has already finished." : body?.error === "forbidden_role" ? "Your role can't cancel Agent runs." : "The run couldn't be cancelled. Try again."));
    await load();
  }

  async function cancelDeploy(jobId: string) {
    setBusy(jobId); setDone(undefined); setMessage(undefined);
    const res = await fetch("/api/control/runners", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "cancel_deploy", jobId }) }).catch(() => null);
    const body = res ? await res.json().catch(() => null) as { ok?: boolean; error?: string } | null : null;
    const ok = res?.ok && body?.ok;
    setMessage(ok ? undefined : body?.error === "job_finished" ? "That deploy has already finished." : body?.error === "forbidden_role" ? "Your role can't stop deploys." : "The deploy couldn't be stopped. Try again.");
    setDone(ok ? "Stop requested. A waiting deploy stops at once; a running one stops at its next step report, and steps already run are not undone." : undefined);
    await load();
    setBusy(undefined);
  }

  if (failed && !data) return <div role="alert" className="cockpit-notice mt-6"><p>Runners couldn&apos;t be read right now.</p><button type="button" onClick={() => void load()} className="cockpit-btn cockpit-btn-sm">Try again</button></div>;
  if (!data) return <p role="status" className="cockpit-loading mt-6" aria-live="polite">Loading runners…</p>;

  const finished = data.jobs.filter((j) => j.durationMs && j.githubDurationMs && j.status === "succeeded");
  const median = (xs: number[]) => { const s = [...xs].sort((a, b) => a - b); return s.length ? s[Math.floor(s.length / 2)]! : null; };
  const v19Median = median(finished.map((j) => j.durationMs!));
  const githubMedian = median(finished.map((j) => j.githubDurationMs!));
  const overall = speedComparison(v19Median, githubMedian);
  const raceMax = Math.max(v19Median ?? 0, githubMedian ?? 0, 1);
  // One scale for every row's time bar, so a long job is visibly longer than a short one.
  const spans = data.jobs.filter((j) => j.finishedAt).map((j) => { const t = waitAndRun(j.createdAt, j.claimedAt, j.finishedAt); return Math.max((t.waitMs ?? 0) + (t.runMs ?? 0), j.githubDurationMs ?? 0); });
  const scale = Math.max(...spans, 1);
  const attention = jobsNeedingLook(data.jobs);
  const counts = { ok: data.jobs.filter((j) => j.status === "succeeded").length, bad: data.jobs.filter((j) => j.status === "failed" || j.status === "timed_out").length, live: data.jobs.filter((j) => j.status === "running" || j.status === "queued").length, flaky: data.jobs.filter((j) => j.flaky).length };

  return (
    <div className="mt-6 space-y-6">
      {failed && readAt && <div role="status" className="cockpit-notice"><p>Couldn&apos;t refresh. These results are from {new Date(readAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}.</p><button type="button" onClick={() => void load()} className="cockpit-btn cockpit-btn-sm">Try again</button></div>}
      {attention.length > 0 && (
        <section aria-label="Tests that need a look" className="cockpit-card cockpit-card-flush">
          <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 border-b border-white/8 px-4 py-3">
            <h2 className="text-sm text-zinc-200"><span className="cockpit-state-dot" data-tone="red" aria-hidden="true" />Needs a look</h2>
            <p className="text-xs text-zinc-400">The newest run on {attention.length === 1 ? "this pull request or branch" : "these pull requests and branches"} failed. A newer run clears it.</p>
          </div>
          <ul>
            {attention.map((job) => {
              const where = job.prNumber ? `#${job.prNumber}` : job.ref;
              const reason = job.status === "timed_out" ? ciReasonLabel(job.reason) : null;
              return (
                <li key={job.id} className="cockpit-job-row">
                  <div className="min-w-0 flex-1">
                    <p className="text-sm text-zinc-100"><span className="font-mono">{job.owner}/{job.name}</span> {where} <span className="font-mono text-xs text-zinc-400">{job.commitSha.slice(0, 7)}</span></p>
                    <p className="text-xs text-rose-300">{job.status === "timed_out" ? "Tests timed out" : "Tests failed"}{reason ? `, ${reason}` : ""}</p>
                  </div>
                  <Link href={`/control/runners/${job.id}`} className="cockpit-btn cockpit-btn-sm cockpit-btn-primary" aria-label={`Read why ${job.owner}/${job.name} ${where} failed`}>Read why</Link>
                  {data.canCancel && (job.attempt ?? 1) < CI_MAX_ATTEMPTS && rerunButton(job.id)}
                </li>
              );
            })}
          </ul>
        </section>
      )}
      {data.flakyReport === null && <p className="text-xs text-zinc-400">Couldn&apos;t read flaky tests for the last 30 days. Try again in a minute.</p>}
      {data.flakyReport && data.flakyReport.flakyPasses > 0 && <FlakyTests report={data.flakyReport} />}
      {overall && (
        <section aria-label="Speed against GitHub" className="cockpit-brief cockpit-race">
          <div className="cockpit-gates-head">
            <p className="cockpit-gates-headline" data-tone={overall.faster ? "green" : undefined}>{overall.label.replace(/ \(.*\)$/, "")}</p>
            <p className="cockpit-gates-detail">Median of the last {finished.length} passing runs, from push to result, on the same commits.</p>
          </div>
          <dl className="cockpit-race-lanes">
            <div data-lane="v19"><dt>V19 Runner</dt><dd><span aria-hidden="true" style={{ "--w": `${(v19Median! / raceMax) * 100}%` } as CSSProperties} /><b>{formatDuration(v19Median!)}</b></dd></div>
            <div data-lane="github"><dt>GitHub Actions</dt><dd><span aria-hidden="true" style={{ "--w": `${(githubMedian! / raceMax) * 100}%` } as CSSProperties} /><b>{formatDuration(githubMedian!)}</b></dd></div>
          </dl>
        </section>
      )}
      <section aria-label="Servers" className="cockpit-card cockpit-card-flush">
        <h2 className="border-b border-white/8 px-4 py-3 text-sm text-zinc-200">Servers</h2>
        {data.servers.length === 0 && <p className="px-4 py-3 text-sm text-zinc-400">Add a server under <Link href="/control/hosting" className="underline">Hosting</Link> first, then switch it on for test jobs here.</p>}
        <ul>{data.servers.map((s) => <RunnerRow key={`${s.id}:${s.ciEnabled}:${s.ciCpus}:${s.ciMemoryMb}:${s.ciScope ?? "all"}:${s.agentRunsEnabled === true}`} server={s} canManage={data.canManage} onSaved={(m) => { setMessage(m); void load(); }} />)}</ul>
      </section>
      <section aria-label="Test jobs" className="cockpit-card cockpit-card-flush">
        <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 border-b border-white/8 px-4 py-3">
          <h2 className="text-sm text-zinc-200">Test jobs</h2>
          <p className="text-xs text-zinc-400">{data.jobs.length > 0 && <><b className="font-medium text-zinc-100">{counts.ok}</b> passed · <b className="font-medium text-zinc-100">{counts.bad}</b> failed{counts.live ? <> · <b className="font-medium text-zinc-100">{counts.live}</b> in progress</> : null}{counts.flaky ? <> · <b className="font-medium text-zinc-100">{counts.flaky}</b> flaky</> : null} · </>}{readAt && !failed ? readAtLabel(readAt, Date.now()) : null}</p>
        </div>
        {data.jobs.length > 0 && <ol aria-label="Recent test jobs, oldest to newest" className="cockpit-audit-strip px-4 pt-3">{[...data.jobs].reverse().map((j) => <li key={j.id} data-tone={(STATUS[j.status] ?? STATUS.queued!).tone} title={`${(STATUS[j.status] ?? STATUS.queued!).label} · ${j.owner}/${j.name} ${j.commitSha.slice(0, 7)}`} />)}</ol>}
        {data.jobs.length === 0 && <p className="cockpit-empty-line px-4 py-3">No test jobs yet. Add <span className="font-mono">.v19/ci.json</span> to a repository and push a commit.</p>}
        <ul>
          {data.jobs.map((job) => {
            const status = STATUS[job.status] ?? STATUS.queued!;
            const speed = speedComparison(job.durationMs, job.githubDurationMs);
            const time = waitAndRun(job.createdAt, job.claimedAt, job.finishedAt);
            const split = waitAndRunLabel(time, job.status);
            const reason = job.status === "cancelled" || job.status === "timed_out" ? ciReasonLabel(job.reason) : null;
            return (
              <li key={job.id} className="cockpit-job-row">
                <Link href={`/control/runners/${job.id}`} className="min-w-0 flex-1 hover:text-white">
                  <p className="text-sm text-zinc-100"><span className="font-mono">{job.owner}/{job.name}</span> {job.prNumber ? `#${job.prNumber}` : job.ref} <span className="font-mono text-xs text-zinc-400">{job.commitSha.slice(0, 7)}</span></p>
                  <p className="text-xs text-zinc-400"><span className="cockpit-state-dot" data-tone={status.tone === "ok" ? "green" : status.tone === "bad" ? "red" : status.tone === "live" ? "blue" : undefined} aria-hidden="true" /><span className="text-zinc-200">{status.label}</span>{job.durationMs ? ` in ${formatDuration(job.durationMs)}` : ""}{reason ? `, ${reason}` : ""}{speed ? ` · ${speed.label}` : ""}{(job.attempt ?? 1) > 1 ? ` · attempt ${job.attempt}` : ""}{job.statusPosted === "not_posted" ? " · not shown on GitHub yet" : ""}</p>
                  {job.flaky && <p className="text-xs text-zinc-200"><span className="cockpit-state-dot" data-tone="red" aria-hidden="true" />{job.flaky.label}{job.flaky.failedStep ? `, first in “${job.flaky.failedStep}”` : ""}</p>}
                  {split && <p className="text-xs text-zinc-500">{split}</p>}
                </Link>
                <span className="cockpit-job-time" data-tone={status.tone} aria-hidden="true" data-tip={split ?? undefined}>
                  <span className="cockpit-job-time-bar"><i data-part="wait" style={{ width: `${Math.min(100, ((time.waitMs ?? 0) / scale) * 100)}%` }} /><i data-part="run" style={{ width: `${Math.min(100, ((time.runMs ?? 0) / scale) * 100)}%` }} /></span>
                  {job.githubDurationMs ? <span className="cockpit-job-time-bar" data-lane="github"><i style={{ width: `${(job.githubDurationMs / scale) * 100}%` }} /></span> : null}
                </span>
                {data.canCancel && (job.status === "queued" || job.status === "running") && <button type="button" onClick={() => void cancel(job.id)} disabled={busy === job.id} aria-busy={busy === job.id} className="cockpit-btn cockpit-btn-sm">{busy === job.id ? "Cancelling…" : "Cancel"}</button>}
                {data.canCancel && (job.attempt ?? 1) < CI_MAX_ATTEMPTS && (job.status === "failed" || job.status === "timed_out" || (job.status === "cancelled" && job.reason !== CI_SUPERSEDED_REASON)) && rerunButton(job.id)}
              </li>
            );
          })}
        </ul>
        {data.jobs.length > 0 && <p className="cockpit-job-key" aria-hidden="true"><span data-part="wait" /> waiting for a runner <span data-part="run" /> running <span data-part="github" /> the same commit on GitHub</p>}
      </section>
      {(data.deploys === null || (data.deploys?.length ?? 0) > 0) && (
        <section aria-label="Deploys" className="cockpit-card cockpit-card-flush">
          <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 border-b border-white/8 px-4 py-3">
            <h2 className="text-sm text-zinc-200">Deploys</h2>
            <p className="text-xs text-zinc-400">Governed deploys the runners carried out from <span className="font-mono">.v19/deploy.json</span>, after every gate passed.</p>
          </div>
          {data.deploys === null && <p className="cockpit-empty-line px-4 py-3">Deploys couldn&apos;t be read right now.</p>}
          <ul>
            {(data.deploys ?? []).map((deploy) => {
              const status = STATUS[deploy.status] ?? STATUS.queued!;
              const reason = deploy.status !== "succeeded" ? runnerDeployReasonLabel(deploy.reason) : null;
              return (
                <li key={deploy.id} className="cockpit-job-row">
                  <div className="min-w-0 flex-1">
                    <p className="text-sm text-zinc-100"><span className="font-mono">{deploy.repository}</span> <span className="font-mono text-xs text-zinc-400">{deploy.commitSha.slice(0, 7)}</span>{deploy.rollbackOf ? <span className="text-xs text-zinc-400"> · rollback</span> : null}</p>
                    <p className="text-xs text-zinc-400"><span className="cockpit-state-dot" data-tone={status.tone === "ok" ? "green" : status.tone === "bad" ? "red" : status.tone === "live" ? "blue" : undefined} aria-hidden="true" /><span className="text-zinc-200">{status.label}</span>{deploy.durationMs ? ` in ${formatDuration(deploy.durationMs)}` : ""}{reason ? `, ${reason}` : ""}{deploy.failedStep ? ` at “${deploy.failedStep}”` : ""}</p>
                    {deploy.steps.length > 0 && <p className="text-xs text-zinc-500">{deploy.steps.map((step) => `${step.name} (${step.status})`).join(" → ")}</p>}
                    {deploy.skippedVariables.length > 0 && <p className="text-xs text-zinc-500">Variables left out, not valid environment names: {deploy.skippedVariables.join(", ")}</p>}
                  </div>
                  {data.canCancel && (deploy.status === "queued" || deploy.status === "running") && <button type="button" onClick={() => void cancelDeploy(deploy.id)} disabled={busy === deploy.id} aria-busy={busy === deploy.id} className="cockpit-btn cockpit-btn-sm">{busy === deploy.id ? "Stopping…" : "Stop"}</button>}
                </li>
              );
            })}
          </ul>
        </section>
      )}
      {((data.agentRuns?.length ?? 0) > 0 || data.servers.some((s) => s.agentRunsEnabled)) && (
        <section aria-label="Agent runs" className="cockpit-card cockpit-card-flush">
          <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 border-b border-white/8 px-4 py-3">
            <h2 className="text-sm text-zinc-200">Agent runs</h2>
            <p className="text-xs text-zinc-400">Commands the V19 Agent ran on its own branches. No secrets, and never counted as the repository&apos;s tests.</p>
          </div>
          {(data.agentRuns?.length ?? 0) === 0 && <p className="cockpit-empty-line px-4 py-3">No Agent runs yet. In Build mode, ask the Agent to run the tests on its branch.</p>}
          <ul>
            {(data.agentRuns ?? []).map((run) => {
              const status = STATUS[run.status] ?? STATUS.queued!;
              const reason = run.status === "cancelled" || run.status === "timed_out" ? ciReasonLabel(run.reason) : null;
              return (
                <li key={run.id} className="cockpit-job-row">
                  <div className="min-w-0 flex-1">
                    <p className="text-sm text-zinc-100"><span className="font-mono">{run.repository}</span> {run.branch} <span className="font-mono text-xs text-zinc-400">{run.commitSha.slice(0, 7)}</span></p>
                    <p className="text-xs text-zinc-400"><span className="cockpit-state-dot" data-tone={status.tone === "ok" ? "green" : status.tone === "bad" ? "red" : status.tone === "live" ? "blue" : undefined} aria-hidden="true" /><span className="text-zinc-200">{status.label}</span>{run.durationMs ? ` in ${formatDuration(run.durationMs)}` : ""}{reason ? `, ${reason}` : ""}{run.commands.length ? ` · ${run.commands.join(", ")}` : ""}</p>
                  </div>
                  {data.canCancel && (run.status === "queued" || run.status === "running") && <button type="button" onClick={() => void cancelAgentRun(run.id)} className="cockpit-btn cockpit-btn-sm">Cancel</button>}
                </li>
              );
            })}
          </ul>
        </section>
      )}
      {message && <div role="alert" className="cockpit-notice" data-tone="red"><p>{message}</p></div>}
      <p role="status" aria-live="polite" className="text-xs text-zinc-400 empty:hidden">{done}</p>
    </div>
  );
}

/** Which repositories and steps passed only on a later attempt of the same commit in the last 30 days. */
function FlakyTests({ report }: { report: FlakyReport }) {
  const repos = report.repos.filter((r) => r.flakyPasses > 0);
  return (
    <section aria-label="Flaky tests" className="cockpit-card cockpit-card-flush">
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 border-b border-white/8 px-4 py-3">
        <h2 className="text-sm text-zinc-200"><span className="cockpit-state-dot" data-tone="red" aria-hidden="true" />Flaky tests</h2>
        <p className="text-xs text-zinc-400">
          <b className="font-medium text-zinc-100">{report.flakyPasses}</b> of {report.finishedCommits} tested commits passed only after a failed attempt, last {report.windowDays} days.{report.capped ? " Only the newest are counted." : ""} The merge check counts those passes; fix the step so it stops failing.
        </p>
      </div>
      <ul>
        {repos.map((repo) => (
          <li key={repo.repository} className="cockpit-job-row">
            <div className="min-w-0 flex-1">
              <p className="font-mono text-sm text-zinc-100">{repo.repository}</p>
              <p className="text-xs text-zinc-400">{flakyRepoLine(repo, report.windowDays)}</p>
              <ul aria-label={`Flaky steps in ${repo.repository}`} className="mt-1 flex flex-wrap gap-2">
                {repo.steps.slice(0, 4).map((step) => (
                  <li key={step.step ?? ""} className="rounded-md border border-white/8 px-2 py-0.5 text-xs text-zinc-300">
                    {step.step ?? "Unnamed step"} <b className="font-medium text-zinc-100">{step.flakyPasses}</b>
                    <span className="text-zinc-500"> · last <span className="font-mono">{step.lastCommit}</span></span>
                  </li>
                ))}
              </ul>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
