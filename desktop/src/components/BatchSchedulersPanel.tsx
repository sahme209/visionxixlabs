import { useCallback, useEffect, useRef, useState } from "react";
import { Pause, Play, RefreshCw } from "lucide-react";
import { desktopClient, type BatchConnectionState, type BatchEvidenceEntry, type BatchProviderId, type BatchSchedulerAction, type BatchSchedulerJob, type BatchSchedulerRun } from "../lib/desktopClient";
import { BATCH_SCHEDULERS, batchSchedulerInfo } from "../lib/batchSchedulers";
import { humanError } from "../lib/errorMessages";
import { DesktopDialog } from "./DesktopDialog";

/**
 * Batches → Schedulers: jobs and runs on every connected scheduler beside
 * Airflow, with governed run now / pause / resume and the evidence of who did
 * what and why. Connecting happens in Apps & Skills → Batch schedulers.
 */
type Load<T> = { state: "loading" } | { state: "ready"; data: T } | { state: "unavailable"; error?: string };
type Review = { job: BatchSchedulerJob; action: BatchSchedulerAction };

const RUN_TONE: Record<BatchSchedulerRun["normalized"], string> = { succeeded: "text-emerald-300", failed: "text-rose-300", running: "text-sky-300", queued: "text-zinc-300", cancelled: "text-zinc-400", unknown: "text-zinc-400" };
const RESULT_LABEL: Record<BatchEvidenceEntry["status"], string> = { completed: "Done", failed: "Failed", refused: "Refused", unknown: "Outcome unknown", requested: "Requested" };
const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" }) : "—");

export function BatchSchedulersPanel({ active = true }: { active?: boolean }) {
  const [connections, setConnections] = useState<Load<BatchConnectionState[]>>({ state: "loading" });
  const [provider, setProvider] = useState<BatchProviderId | null>(null);
  const [jobs, setJobs] = useState<Load<{ jobs: BatchSchedulerJob[]; actionsEnabled: boolean }>>({ state: "loading" });
  const [jobId, setJobId] = useState<string | null>(null);
  const [runs, setRuns] = useState<Load<BatchSchedulerRun[]> | null>(null);
  const [evidence, setEvidence] = useState<Load<BatchEvidenceEntry[]>>({ state: "loading" });
  const [review, setReview] = useState<Review | null>(null);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);

  const loadEvidence = useCallback(async () => {
    const r = await desktopClient.batchEvidence().catch(() => null);
    if (mounted.current) setEvidence(r?.ok ? { state: "ready", data: r.data.entries } : { state: "unavailable" });
  }, []);
  const loadConnections = useCallback(async () => {
    setConnections({ state: "loading" });
    const results = await Promise.all(BATCH_SCHEDULERS.map((s) => desktopClient.batchConnection(s.id).catch(() => null)));
    if (!mounted.current) return;
    if (results.some((r) => !r?.ok)) { setConnections({ state: "unavailable" }); return; }
    const connected = results.flatMap((r) => (r?.ok && r.data.connected ? [r.data] : []));
    setConnections({ state: "ready", data: connected });
    setProvider((current) => (current && connected.some((c) => c.provider === current) ? current : connected[0]?.provider ?? null));
  }, []);
  const loadJobs = useCallback(async (p: BatchProviderId) => {
    setJobs({ state: "loading" }); setRuns(null);
    const r = await desktopClient.batchJobs(p).catch(() => null);
    if (!mounted.current) return;
    setJobs(r?.ok ? { state: "ready", data: { jobs: r.data.jobs, actionsEnabled: r.data.actionsEnabled } } : { state: "unavailable", error: r && !r.ok ? r.error : undefined });
  }, []);
  const loadRuns = useCallback(async (p: BatchProviderId, id: string) => {
    setRuns({ state: "loading" });
    const r = await desktopClient.batchRuns(p, id).catch(() => null);
    if (mounted.current) setRuns(r?.ok ? { state: "ready", data: r.data.runs } : { state: "unavailable", error: r && !r.ok ? r.error : undefined });
  }, []);

  useEffect(() => { if (active) { void loadConnections(); void loadEvidence(); } }, [active, loadConnections, loadEvidence]);
  useEffect(() => { setJobId(null); if (provider) void loadJobs(provider); }, [provider, loadJobs]);

  async function confirm() {
    if (!review || !provider || reason.trim().length < 3) return;
    const { job, action } = review;
    setBusy(true); setNotice(null);
    try {
      const r = await desktopClient.batchAction(provider, { jobId: job.id, action, reason: reason.trim() });
      if (!mounted.current) return;
      const info = batchSchedulerInfo(provider);
      if (r.ok) setNotice(action === "trigger" ? `Started ${job.name}${r.data.runId ? ` (run ${r.data.runId})` : ""}. Recorded as evidence.` : `${action === "pause" ? info.pauseVerb : info.resumeVerb} done for ${job.name}. Recorded as evidence.`);
      else setNotice(humanError(r.error, "The scheduler refused this action or its outcome couldn't be confirmed. Check the scheduler before trying again; the attempt is in Recent actions."));
      setReview(null); setReason("");
      await Promise.all([loadJobs(provider), loadEvidence(), jobId === job.id ? loadRuns(provider, job.id) : Promise.resolve()]);
    } finally { if (mounted.current) setBusy(false); }
  }

  const info = provider ? batchSchedulerInfo(provider) : null;
  const connected = connections.state === "ready" ? connections.data : [];
  return <div className="mt-6 space-y-6">
    {connections.state === "loading" && <p role="status" className="craft-loading">Checking scheduler connections…</p>}
    {connections.state === "unavailable" && <div role="alert" className="rounded-xl border border-white/10 p-4 text-xs text-zinc-400">Scheduler connections couldn’t be checked. <button type="button" className="btn-secondary btn-quiet ml-2" onClick={() => void loadConnections()}>Retry</button></div>}
    {connections.state === "ready" && connected.length === 0 && <div className="rounded-2xl border border-white/10 bg-white/4 p-6">
      <h2 className="text-sm font-medium">Connect a batch scheduler</h2>
      <p className="mt-2 max-w-2xl text-xs leading-5 text-zinc-500">Besides Airflow, V19 works with {BATCH_SCHEDULERS.map((s) => s.label).join(", ")}. An owner or admin connects them in Apps &amp; Skills → Batch schedulers; their jobs and runs then appear here, and you can run, pause and resume them with a recorded reason.</p>
    </div>}

    {connected.length > 0 && <section aria-labelledby="sched-jobs" className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
      <div className="min-w-0 rounded-2xl border border-white/[0.07] bg-white/[0.018] p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="sched-jobs" className="text-sm font-medium">Jobs</h2>
          <div className="flex items-center gap-2">
            <label className="sr-only" htmlFor="sched-provider">Scheduler</label>
            <select id="sched-provider" className="min-h-9 rounded-lg border border-white/10 bg-white/2.5 px-2 text-xs" value={provider ?? ""} onChange={(e) => setProvider(e.target.value as BatchProviderId)}>
              {connected.map((c) => <option key={c.provider} value={c.provider}>{batchSchedulerInfo(c.provider).label}</option>)}
            </select>
            <button type="button" aria-label="Refresh jobs" className="btn-secondary btn-quiet" disabled={!provider || jobs.state === "loading"} onClick={() => provider && void loadJobs(provider)}><RefreshCw className="h-3.5 w-3.5" /></button>
          </div>
        </div>
        {jobs.state === "loading" && <p role="status" className="craft-loading mt-4">Reading jobs…</p>}
        {jobs.state === "unavailable" && <p role="alert" className="mt-4 text-xs text-zinc-400">{humanError(jobs.error, "Jobs couldn’t be read from the scheduler. Check the connection and try again.")}</p>}
        {jobs.state === "ready" && !jobs.data.actionsEnabled && <p className="mt-3 text-[11px] leading-4 text-zinc-500">Read-only connection. An owner or admin can allow run now, {info?.pauseVerb.toLowerCase()} and {info?.resumeVerb.toLowerCase()} in Apps &amp; Skills.</p>}
        {jobs.state === "ready" && jobs.data.jobs.length === 0 && <p className="craft-empty-line mt-4">No {info?.jobNoun}s found on the first page.</p>}
        {jobs.state === "ready" && jobs.data.jobs.length > 0 && <ul className="mt-3 divide-y divide-white/[0.06]">
          {jobs.data.jobs.map((job) => <li key={job.id} className="flex flex-wrap items-center gap-3 py-2.5">
            <button type="button" aria-pressed={jobId === job.id} onClick={() => { setJobId(job.id); if (provider) void loadRuns(provider, job.id); }} className={`min-w-0 flex-1 text-left ${jobId === job.id ? "text-zinc-100" : "text-zinc-300"}`}>
              <span className="block truncate text-sm">{job.name}</span>
              <span className="block truncate text-[11px] text-zinc-500">{job.paused === true ? `${info?.pauseVerb === "Hold" ? "Held" : "Paused"} · ` : ""}{job.detail ?? ""}</span>
            </button>
            {jobs.data.actionsEnabled && <div className="flex gap-1.5">
              {job.canTrigger && <button type="button" className="btn-secondary btn-quiet text-xs" disabled={busy} onClick={() => setReview({ job, action: "trigger" })}><Play className="mr-1 inline h-3 w-3" />Run now</button>}
              {job.canPause && <button type="button" className="btn-secondary btn-quiet text-xs" disabled={busy} onClick={() => setReview({ job, action: job.paused ? "resume" : "pause" })}>{job.paused ? <><Play className="mr-1 inline h-3 w-3" />{info?.resumeVerb}</> : <><Pause className="mr-1 inline h-3 w-3" />{info?.pauseVerb}</>}</button>}
            </div>}
          </li>)}
        </ul>}
      </div>

      <div className="min-w-0 rounded-2xl border border-white/[0.07] bg-white/[0.018] p-4" aria-live="polite">
        <h2 className="text-sm font-medium">Runs</h2>
        {!jobId && <p className="craft-empty-line mt-4">Choose a {info?.jobNoun ?? "job"} to see its latest runs.</p>}
        {runs?.state === "loading" && <p role="status" className="craft-loading mt-4">Reading runs…</p>}
        {runs?.state === "unavailable" && <p role="alert" className="mt-4 text-xs text-zinc-400">{humanError(runs.error, "Runs couldn’t be read. Try again.")}</p>}
        {runs?.state === "ready" && runs.data.length === 0 && <p className="craft-empty-line mt-4">No runs yet.</p>}
        {runs?.state === "ready" && runs.data.length > 0 && <table className="mt-3 w-full text-left text-xs">
          <thead className="text-zinc-500"><tr><th className="py-1 font-normal">Run</th><th className="font-normal">State</th><th className="font-normal">Started</th><th className="font-normal">Ended</th></tr></thead>
          <tbody>{runs.data.map((r) => <tr key={r.id} className="border-t border-white/[0.06]"><td className="max-w-[12rem] truncate py-1.5 font-mono text-[11px] text-zinc-400" title={r.id}>{r.id}</td><td className={RUN_TONE[r.normalized]}>{r.state}</td><td className="text-zinc-400">{when(r.startedAt)}</td><td className="text-zinc-400">{when(r.endedAt)}</td></tr>)}</tbody>
        </table>}
      </div>
    </section>}

    {notice && <div role="status" className="rounded-xl border border-white/8 bg-white/3 px-4 py-3 text-xs text-zinc-300">{notice}</div>}

    <section aria-labelledby="sched-evidence" className="rounded-2xl border border-white/[0.07] bg-white/[0.018] p-4">
      <h2 id="sched-evidence" className="text-sm font-medium">Recent actions</h2>
      <p className="mt-1 text-[11px] text-zinc-500">Every run now, pause and resume across Airflow and your schedulers: who, why and what happened. The record is written before the scheduler is called.</p>
      {evidence.state === "loading" && <p role="status" className="craft-loading mt-3">Loading recent actions…</p>}
      {evidence.state === "unavailable" && <p role="alert" className="mt-3 text-xs text-zinc-400">Recent actions couldn’t be read. Try again shortly.</p>}
      {evidence.state === "ready" && evidence.data.length === 0 && <p className="craft-empty-line mt-3">No batch actions yet.</p>}
      {evidence.state === "ready" && evidence.data.length > 0 && <ul className="mt-3 divide-y divide-white/[0.06]">
        {evidence.data.map((e) => <li key={e.id} className="grid gap-1 py-2 text-xs sm:grid-cols-[8rem_minmax(0,1fr)_7rem]">
          <span className="text-zinc-500">{when(e.at)}</span>
          <span className="min-w-0 text-zinc-300"><span className="text-zinc-100">{e.action === "trigger" ? "Run now" : e.action === "pause" ? "Pause" : "Resume"}</span> · {e.providerLabel} · <span className="break-all">{e.jobId}</span>{e.actor ? ` · ${e.actor}` : ""}{e.reason ? <span className="block text-zinc-500">“{e.reason}”</span> : null}</span>
          <span className={e.status === "completed" ? "text-emerald-300" : e.status === "requested" ? "text-zinc-400" : "text-rose-300"}>{RESULT_LABEL[e.status]}</span>
        </li>)}
      </ul>}
    </section>

    {review && info && <DesktopDialog label={`${review.action === "trigger" ? "Run" : review.action === "pause" ? info.pauseVerb : info.resumeVerb} ${review.job.name}`} busy={busy} onClose={() => { setReview(null); setReason(""); }}>
      <h2 className="text-sm font-semibold">{review.action === "trigger" ? `Run ${review.job.name} now?` : `${review.action === "pause" ? info.pauseVerb : info.resumeVerb} ${review.job.name}?`}</h2>
      <p className="mt-2 text-xs leading-5 text-zinc-400">{review.action === "trigger"
        ? `Starts one real run on ${info.label} with the ${info.jobNoun}'s own stored definition. V19 sends no parameters. Its tasks may change external systems.`
        : review.action === "pause"
          ? (provider === "control_m" ? "Holds the job's latest run that hasn't ended. Control-M won't start it until it is freed." : `Stops ${info.label} from starting new scheduled runs. Runs already going keep going.`)
          : (provider === "control_m" ? "Frees the job's held run so Control-M can start it." : `Lets ${info.label} start scheduled runs again.`)}</p>
      <label htmlFor="sched-reason" className="mt-4 block text-xs text-zinc-400">Reason (recorded as evidence)</label>
      <textarea id="sched-reason" value={reason} onChange={(e) => setReason(e.target.value)} rows={3} maxLength={500} placeholder="e.g. Re-run after the upstream data fix in INC-1234" className="mt-1 w-full rounded-lg border border-white/10 bg-black/30 px-3 py-2 text-sm" />
      <div className="mt-4 flex justify-end gap-2">
        <button type="button" className="btn-secondary" onClick={() => { setReview(null); setReason(""); }}>Cancel</button>
        <button type="button" className="btn-primary" disabled={busy || reason.trim().length < 3} onClick={() => void confirm()}>{busy ? "Working…" : review.action === "trigger" ? "Run now" : review.action === "pause" ? info.pauseVerb : info.resumeVerb}</button>
      </div>
    </DesktopDialog>}
  </div>;
}
