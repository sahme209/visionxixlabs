"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { CI_SUPERSEDED_REASON, ciReasonLabel, formatDuration, speedComparison, waitAndRun, waitAndRunLabel } from "@/lib/ci/ciKernel";

type Server = { id: string; name: string; health: string; facts: { architecture?: string; memoryMb?: number }; ciEnabled: boolean; ciCpus: number; ciMemoryMb: number; ciScope?: "all" | "newest_main" };
type Job = { id: string; owner: string; name: string; commitSha: string; ref: string; prNumber: number | null; event: string; status: string; createdAt: string; claimedAt: string | null; finishedAt: string | null; durationMs: number | null; reason: string | null; statusPosted: string | null; githubDurationMs: number | null; githubWorkflow: string | null };
type Data = { canManage: boolean; canCancel: boolean; servers: Server[]; jobs: Job[] };

const STATUS: Record<string, { label: string; className: string }> = {
  queued: { label: "Queued", className: "text-zinc-300" },
  running: { label: "Running", className: "text-sky-300" },
  succeeded: { label: "Passed", className: "text-emerald-300" },
  failed: { label: "Failed", className: "text-rose-300" },
  timed_out: { label: "Timed out", className: "text-rose-300" },
  cancelled: { label: "Cancelled", className: "text-zinc-400" },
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
  return (
    <li className="flex flex-wrap items-end justify-between gap-3 border-t border-white/5 px-4 py-3 first:border-t-0">
      <div className="min-w-0">
        <p className="text-sm text-zinc-100">{server.name}</p>
        <p className="text-xs text-zinc-400">{server.health === "online" ? "Online" : server.health === "waiting_for_agent" ? "Waiting for its agent" : "Offline"}{server.facts.architecture ? ` · ${server.facts.architecture}` : ""}{server.facts.memoryMb ? ` · ${Math.round(server.facts.memoryMb / 1024)} GB` : ""} · {server.ciEnabled ? (server.ciScope === "newest_main" ? "Tests the newest commit on the main branch" : "Runs test jobs") : "Doesn't run test jobs"}</p>
      </div>
      {canManage && (
        <div className="flex flex-wrap items-end gap-2">
          <label className="text-xs text-zinc-400">CPUs<input type="number" min={1} max={64} value={cpus} onChange={(e) => setCpus(Number(e.target.value))} className="mt-1 block w-20 rounded-md border border-white/10 bg-black px-2 py-1 text-sm text-zinc-100" /></label>
          <label className="text-xs text-zinc-400">Memory (MB)<input type="number" min={2048} max={262144} step={1024} value={memoryMb} onChange={(e) => setMemoryMb(Number(e.target.value))} className="mt-1 block w-28 rounded-md border border-white/10 bg-black px-2 py-1 text-sm text-zinc-100" /></label>
          <label className="text-xs text-zinc-400">Tests
            <select value={scope} onChange={(e) => setScope(e.target.value === "newest_main" ? "newest_main" : "all")} title="Choose the second option for a machine that is rented by the hour and starts on demand: it tests the main branch only, and when several commits wait it tests the newest." className="mt-1 block rounded-md border border-white/10 bg-black px-2 py-1 text-sm text-zinc-100">
              <option value="all">Pull requests and the main branch</option>
              <option value="newest_main">Newest commit on the main branch only</option>
            </select>
          </label>
          <button type="button" disabled={busy} onClick={() => void save(true)} className="cockpit-btn cockpit-btn-sm disabled:opacity-50">{server.ciEnabled ? "Save" : "Run test jobs here"}</button>
          {server.ciEnabled && <button type="button" disabled={busy} onClick={() => void save(false)} className="cockpit-btn cockpit-btn-sm disabled:opacity-50">Stop running test jobs</button>}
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
  const load = useCallback(async () => {
    const res = await fetch("/api/control/runners", { cache: "no-store" }).catch(() => null);
    const body = res ? await res.json().catch(() => null) as { ok?: boolean; data?: Data } | null : null;
    if (res?.ok && body?.ok && body.data) { setData(body.data); setFailed(false); } else setFailed(true);
  }, []);
  useEffect(() => { void load(); const t = setInterval(() => void load(), 10_000); return () => clearInterval(t); }, [load]);

  async function rerun(jobId: string) {
    const res = await fetch("/api/control/runners", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "rerun", jobId }) }).catch(() => null);
    const body = res ? await res.json().catch(() => null) as { ok?: boolean; error?: string } | null : null;
    setMessage(res?.ok && body?.ok ? undefined : (body?.error === "forbidden_role" ? "Your role can't run test jobs again." : ERRORS[body?.error ?? ""]) ?? "The job couldn't be queued again. Try again.");
    await load();
  }

  async function cancel(jobId: string) {
    const res = await fetch("/api/control/runners", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "cancel", jobId }) }).catch(() => null);
    const body = res ? await res.json().catch(() => null) as { ok?: boolean; error?: string } | null : null;
    setMessage(res?.ok && body?.ok ? undefined : ERRORS[body?.error ?? ""] ?? "The job couldn't be cancelled. Try again.");
    await load();
  }

  if (failed && !data) return <div role="alert" className="cockpit-notice mt-6"><p>Runners couldn&apos;t be read right now.</p><button type="button" onClick={() => void load()} className="cockpit-btn cockpit-btn-sm">Try again</button></div>;
  if (!data) return <p role="status" className="cockpit-loading mt-6" aria-live="polite">Loading runners…</p>;

  const finished = data.jobs.filter((j) => j.durationMs && j.githubDurationMs && j.status === "succeeded");
  const median = (xs: number[]) => { const s = [...xs].sort((a, b) => a - b); return s.length ? s[Math.floor(s.length / 2)]! : null; };
  const v19Median = median(finished.map((j) => j.durationMs!));
  const githubMedian = median(finished.map((j) => j.githubDurationMs!));
  const overall = speedComparison(v19Median, githubMedian);

  return (
    <div className="mt-6 space-y-6">
      {overall && (
        <section aria-label="Speed against GitHub" className="rounded-xl border border-white/10 p-4">
          <p className="text-xs text-zinc-400">Median of the last {finished.length} passing runs, from push to result, against GitHub Actions on the same commits</p>
          <p className="mt-1 text-2xl font-semibold text-zinc-100">{formatDuration(v19Median!)} <span className="text-base font-normal text-zinc-400">on V19 · {formatDuration(githubMedian!)} on GitHub</span></p>
          <p className={`mt-1 text-sm ${overall.faster ? "text-emerald-300" : "text-zinc-300"}`}>{overall.label}</p>
        </section>
      )}
      <section aria-label="Servers" className="rounded-xl border border-white/10">
        <h2 className="border-b border-white/8 px-4 py-3 text-sm text-zinc-200">Servers</h2>
        {data.servers.length === 0 && <p className="px-4 py-3 text-sm text-zinc-400">Add a server under <Link href="/control/hosting" className="underline">Hosting</Link> first, then switch it on for test jobs here.</p>}
        <ul>{data.servers.map((s) => <RunnerRow key={`${s.id}:${s.ciEnabled}:${s.ciCpus}:${s.ciMemoryMb}:${s.ciScope ?? "all"}`} server={s} canManage={data.canManage} onSaved={(m) => { setMessage(m); void load(); }} />)}</ul>
      </section>
      <section aria-label="Test jobs" className="rounded-xl border border-white/10">
        <h2 className="border-b border-white/8 px-4 py-3 text-sm text-zinc-200">Test jobs</h2>
        {data.jobs.length === 0 && <p className="px-4 py-3 text-sm text-zinc-400">No test jobs yet. Add <span className="font-mono">.v19/ci.json</span> to a repository and push a commit.</p>}
        <ul>
          {data.jobs.map((job) => {
            const status = STATUS[job.status] ?? STATUS.queued!;
            const speed = speedComparison(job.durationMs, job.githubDurationMs);
            const split = waitAndRunLabel(waitAndRun(job.createdAt, job.claimedAt, job.finishedAt), job.status);
            const reason = job.status === "cancelled" || job.status === "timed_out" ? ciReasonLabel(job.reason) : null;
            return (
              <li key={job.id} className="flex flex-wrap items-center justify-between gap-3 border-t border-white/5 px-4 py-3 first:border-t-0">
                <Link href={`/control/runners/${job.id}`} className="min-w-0 hover:text-white">
                  <p className="text-sm text-zinc-100"><span className="font-mono">{job.owner}/{job.name}</span> {job.prNumber ? `#${job.prNumber}` : job.ref} <span className="font-mono text-xs text-zinc-400">{job.commitSha.slice(0, 7)}</span></p>
                  <p className="text-xs text-zinc-400"><span className={status.className}>{status.label}</span>{job.durationMs ? ` in ${formatDuration(job.durationMs)}` : ""}{reason ? `, ${reason}` : ""}{speed ? ` · ${speed.label}` : ""}{job.statusPosted === "not_posted" ? " · not shown on GitHub yet" : ""}</p>
                  {split && <p className="text-xs text-zinc-500">{split}</p>}
                </Link>
                {data.canCancel && (job.status === "queued" || job.status === "running") && <button type="button" onClick={() => void cancel(job.id)} className="cockpit-btn cockpit-btn-sm">Cancel</button>}
                {data.canCancel && (job.status === "failed" || job.status === "timed_out" || (job.status === "cancelled" && job.reason !== CI_SUPERSEDED_REASON)) && <button type="button" onClick={() => void rerun(job.id)} className="cockpit-btn cockpit-btn-sm">Run again</button>}
              </li>
            );
          })}
        </ul>
      </section>
      {message && <p role="alert" className="text-sm text-zinc-200">{message}</p>}
    </div>
  );
}
