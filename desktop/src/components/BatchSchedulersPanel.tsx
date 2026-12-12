import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Pause, Play, RefreshCw, Search, Square } from "lucide-react";
import { desktopClient, type BatchConnectionState, type BatchEvidenceEntry, type BatchProviderId, type BatchSchedulerAction, type BatchSchedulerJob, type BatchSchedulerRun } from "../lib/desktopClient";
import { ago, BATCH_SCHEDULERS, batchSchedulerInfo, duration, RUN_DOT, RUN_WORD, urgency } from "../lib/batchSchedulers";
import { humanError } from "../lib/errorMessages";
import { DesktopDialog } from "./DesktopDialog";
import { Notice } from "./Notice";

/**
 * Batches → Other schedulers: every connected scheduler beside Airflow on one
 * board. Jobs whose latest run failed (or ended with an unknown outcome) come
 * first, with the next step beside them; the rest are sorted by how soon they
 * need a person. Run now / pause / resume / stop a run need a reason and are recorded as
 * evidence. Connecting happens in Apps & Skills → Batch schedulers.
 */
type Load<T> = { state: "loading" } | { state: "ready"; data: T } | { state: "unavailable"; error?: string };
type JobsData = { jobs: BatchSchedulerJob[]; actionsEnabled: boolean; pageOnFailure: boolean };
type Review = { provider: BatchProviderId; job: BatchSchedulerJob; action: BatchSchedulerAction; run?: BatchSchedulerRun };
type Pick = { provider: BatchProviderId; job: BatchSchedulerJob };
type Flash = { tone: "ok" | "bad"; text: string };

const REFRESH_MS = 60_000;
const RESULT_LABEL: Record<BatchEvidenceEntry["status"], string> = { completed: "Done", failed: "Failed", refused: "Refused", unknown: "Outcome unknown", requested: "Requested" };
const RESULT_TONE: Record<BatchEvidenceEntry["status"], string> = { completed: "text-emerald-300", requested: "text-zinc-400", failed: "text-rose-300", refused: "text-zinc-300", unknown: "text-rose-300" };
const ACTION_WORD: Record<BatchSchedulerAction, string> = { trigger: "Run now", pause: "Pause", resume: "Resume", cancel: "Stop run" };
/** What stopping a run does on each scheduler, said before the person confirms. */
const STOP_EFFECT: Record<BatchProviderId, string> = {
  prefect: "Prefect moves the flow run to Cancelling and its worker ends it.",
  dagster: "Dagster terminates the run; steps already finished stay finished.",
  argo_workflows: "Argo stops the workflow. Its exit handlers still run.",
  control_m: "Control-M kills the job run.",
  databricks: "Databricks cancels the run; it shows Terminating, then Canceled.",
  kubernetes_cronjobs: "Kubernetes suspends the Job and ends its pods. The Job stays, marked Suspended.",
};
const key = (p: BatchProviderId, id: string) => `${p}|${id}`;
const pastTense = (p: BatchProviderId, a: BatchSchedulerAction) => a === "trigger" ? "Started" : a === "cancel" ? "Asked to stop a run of" : `${a === "pause" ? batchSchedulerInfo(p).pauseVerb : batchSchedulerInfo(p).resumeVerb} done for`;
const pendingWord = (p: BatchProviderId, a: BatchSchedulerAction) => a === "trigger" ? "Starting…" : a === "cancel" ? "Stopping…" : `${a === "pause" ? batchSchedulerInfo(p).pauseVerb : batchSchedulerInfo(p).resumeVerb}…`;
const actionVerb = (p: BatchProviderId, a: BatchSchedulerAction) => a === "trigger" ? "Run now" : a === "cancel" ? "Stop run" : a === "pause" ? batchSchedulerInfo(p).pauseVerb : batchSchedulerInfo(p).resumeVerb;

function Dot({ state, className = "" }: { state: BatchSchedulerRun["normalized"] | null; className?: string }) {
  return <span aria-hidden className={`inline-block h-2 w-2 shrink-0 rounded-full ${state ? RUN_DOT[state] : "border border-zinc-600"} ${state === "running" ? "animate-pulse" : ""} ${className}`} />;
}

export function BatchSchedulersPanel({ active = true }: { active?: boolean }) {
  const [connections, setConnections] = useState<Load<BatchConnectionState[]>>({ state: "loading" });
  const [jobsBy, setJobsBy] = useState<Partial<Record<BatchProviderId, Load<JobsData>>>>({});
  const [provider, setProvider] = useState<BatchProviderId | null>(null);
  const [picked, setPicked] = useState<Pick | null>(null);
  const [runs, setRuns] = useState<Load<BatchSchedulerRun[]> | null>(null);
  const [evidence, setEvidence] = useState<Load<BatchEvidenceEntry[]>>({ state: "loading" });
  const [review, setReview] = useState<Review | null>(null);
  const [reason, setReason] = useState("");
  const [pending, setPending] = useState<Record<string, BatchSchedulerAction>>({});
  const [flash, setFlash] = useState<Record<string, Flash>>({});
  const [query, setQuery] = useState("");
  const [updatedAt, setUpdatedAt] = useState<number | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const mounted = useRef(true);
  const runsPanel = useRef<HTMLDivElement>(null);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);

  const loadEvidence = useCallback(async () => {
    const r = await desktopClient.batchEvidence().catch(() => null);
    if (mounted.current) setEvidence(r?.ok ? { state: "ready", data: r.data.entries } : { state: "unavailable" });
  }, []);
  const loadJobs = useCallback(async (p: BatchProviderId, quiet = false) => {
    if (!quiet) setJobsBy((m) => ({ ...m, [p]: { state: "loading" } }));
    const r = await desktopClient.batchJobs(p).catch(() => null);
    if (!mounted.current) return;
    const next: Load<JobsData> = r?.ok ? { state: "ready", data: { jobs: r.data.jobs, actionsEnabled: r.data.actionsEnabled, pageOnFailure: r.data.pageOnFailure === true } } : { state: "unavailable", error: r && !r.ok ? r.error : undefined };
    // A quiet refresh that fails keeps what is on screen rather than blanking it; the freshness line says when it was last read.
    setJobsBy((m) => (quiet && next.state === "unavailable" && m[p]?.state === "ready" ? m : { ...m, [p]: next }));
  }, []);
  const loadRuns = useCallback(async (p: BatchProviderId, id: string, quiet = false) => {
    if (!quiet) setRuns({ state: "loading" });
    const r = await desktopClient.batchRuns(p, id).catch(() => null);
    if (!mounted.current) return;
    if (r?.ok) setRuns({ state: "ready", data: r.data.runs });
    else if (!quiet) setRuns({ state: "unavailable", error: r && !r.ok ? r.error : undefined });
  }, []);
  const loadAll = useCallback(async (quiet = false) => {
    if (!quiet) setConnections({ state: "loading" });
    const results = await Promise.all(BATCH_SCHEDULERS.map((s) => desktopClient.batchConnection(s.id).catch(() => null)));
    if (!mounted.current) return;
    if (results.some((r) => !r?.ok)) { if (!quiet) setConnections({ state: "unavailable" }); return; }
    const connected = results.flatMap((r) => (r?.ok && r.data.connected ? [r.data] : []));
    setConnections({ state: "ready", data: connected });
    setProvider((current) => (current && connected.some((c) => c.provider === current) ? current : connected[0]?.provider ?? null));
    await Promise.all([...connected.map((c) => loadJobs(c.provider, quiet)), loadEvidence()]);
    if (mounted.current) { setUpdatedAt(Date.now()); setNow(Date.now()); }
  }, [loadEvidence, loadJobs]);

  useEffect(() => { if (active) void loadAll(); }, [active, loadAll]);
  // Live while you look: re-read every minute when the window is visible, and keep "x min ago" honest.
  const pickedRef = useRef(picked); pickedRef.current = picked;
  useEffect(() => {
    if (!active) return;
    const tick = window.setInterval(() => setNow(Date.now()), 15_000);
    const refresh = window.setInterval(() => {
      if (document.visibilityState !== "visible") return;
      void loadAll(true);
      const p = pickedRef.current; if (p) void loadRuns(p.provider, p.job.id, true);
    }, REFRESH_MS);
    return () => { window.clearInterval(tick); window.clearInterval(refresh); };
  }, [active, loadAll, loadRuns]);

  function pick(p: BatchProviderId, job: BatchSchedulerJob, scroll = false) {
    setProvider(p); setPicked({ provider: p, job }); void loadRuns(p, job.id);
    if (scroll) window.requestAnimationFrame(() => runsPanel.current?.scrollIntoView?.({ block: "nearest", behavior: "smooth" }));
  }

  async function confirm() {
    if (!review || reason.trim().length < 3) return;
    const { provider: p, job, action, run } = review;
    const k = key(p, job.id);
    setReview(null); setReason("");
    setPending((m) => ({ ...m, [k]: action }));
    setFlash((m) => { const { [k]: _drop, ...rest } = m; return rest; });
    try {
      const r = await desktopClient.batchAction(p, { jobId: job.id, action, reason: reason.trim(), ...(action === "cancel" && run ? { runId: run.id } : {}) }).catch(() => null);
      if (!mounted.current) return;
      const text = r?.ok
        ? action === "cancel"
          ? `${batchSchedulerInfo(p).label} accepted the stop for run ${run?.id ?? ""} of ${job.name}; it may take a moment to end. Recorded as evidence.`
          : `${pastTense(p, action)} ${job.name}${action === "trigger" && r.data.runId ? ` (run ${r.data.runId})` : ""}. Recorded as evidence.`
        : humanError(r && !r.ok ? r.error : undefined, "The scheduler refused this or its outcome couldn't be confirmed. Check the scheduler before trying again; the attempt is in Recent actions.");
      setFlash((m) => ({ ...m, [k]: { tone: r?.ok ? "ok" : "bad", text } }));
      await Promise.all([loadJobs(p, true), loadEvidence(), pickedRef.current && key(pickedRef.current.provider, pickedRef.current.job.id) === k ? loadRuns(p, job.id, true) : Promise.resolve()]);
      // A new run often takes a few seconds to appear; look once more so it shows without a click.
      if (r?.ok && (action === "trigger" || action === "cancel")) window.setTimeout(() => { if (!mounted.current) return; void loadJobs(p, true); const cur = pickedRef.current; if (cur && key(cur.provider, cur.job.id) === k) void loadRuns(p, job.id, true); }, 5_000);
      if (mounted.current) setUpdatedAt(Date.now());
    } finally {
      if (mounted.current) setPending((m) => { const { [k]: _drop, ...rest } = m; return rest; });
    }
  }

  const connected = connections.state === "ready" ? connections.data : [];
  const ready = useMemo(() => connected.flatMap((c) => { const l = jobsBy[c.provider]; return l?.state === "ready" ? [{ provider: c.provider, ...l.data }] : []; }), [connected, jobsBy]);
  const attention = useMemo(() => ready.flatMap((s) => s.jobs.filter((j) => j.lastRun?.normalized === "failed" || j.lastRun?.normalized === "unknown").map((job) => ({ provider: s.provider, actionsEnabled: s.actionsEnabled, job })))
    .sort((a, b) => urgency(a.job.lastRun?.normalized, a.job.paused) - urgency(b.job.lastRun?.normalized, b.job.paused) || (b.job.lastRun?.startedAt ?? "").localeCompare(a.job.lastRun?.startedAt ?? "")), [ready]);
  const totals = useMemo(() => {
    const jobs = ready.flatMap((s) => s.jobs);
    return { jobs: jobs.length, running: jobs.filter((j) => j.lastRun?.normalized === "running").length, known: jobs.some((j) => j.lastRun !== undefined) };
  }, [ready]);
  const current = provider ? jobsBy[provider] : undefined;
  const info = provider ? batchSchedulerInfo(provider) : null;
  const shown = useMemo(() => {
    if (current?.state !== "ready") return [];
    const q = query.trim().toLowerCase();
    return current.data.jobs.filter((j) => !q || j.name.toLowerCase().includes(q) || (j.detail ?? "").toLowerCase().includes(q))
      .slice().sort((a, b) => urgency(a.lastRun?.normalized, a.paused) - urgency(b.lastRun?.normalized, b.paused) || a.name.localeCompare(b.name));
  }, [current, query]);
  const pickedKey = picked ? key(picked.provider, picked.job.id) : null;

  function actions(p: BatchProviderId, job: BatchSchedulerJob, actionsEnabled: boolean, runLabel = "Run now") {
    if (!actionsEnabled) return null;
    const busy = Boolean(pending[key(p, job.id)]);
    const s = batchSchedulerInfo(p);
    return <div className="flex shrink-0 gap-1.5">
      {job.canTrigger && <button type="button" className="btn-secondary btn-quiet text-xs" disabled={busy} aria-label={`${runLabel} ${job.name}`} onClick={() => setReview({ provider: p, job, action: "trigger" })}><Play className="mr-1 inline h-3 w-3" />{runLabel}</button>}
      {job.canPause && <button type="button" className="btn-secondary btn-quiet text-xs" disabled={busy} aria-label={`${job.paused ? s.resumeVerb : s.pauseVerb} ${job.name}`} onClick={() => setReview({ provider: p, job, action: job.paused ? "resume" : "pause" })}>{job.paused ? <><Play className="mr-1 inline h-3 w-3" />{s.resumeVerb}</> : <><Pause className="mr-1 inline h-3 w-3" />{s.pauseVerb}</>}</button>}
    </div>;
  }
  function status(p: BatchProviderId, job: BatchSchedulerJob) {
    const k = key(p, job.id); const doing = pending[k]; const f = flash[k];
    if (doing) return <span role="status" className="text-sky-300">{pendingWord(p, doing)}</span>;
    if (f) return <span role="status" className={f.tone === "ok" ? "text-emerald-300" : "text-rose-300"}>{f.text}</span>;
    const run = job.lastRun;
    const held = job.paused === true ? (batchSchedulerInfo(p).pauseVerb === "Hold" ? "Held · " : batchSchedulerInfo(p).pauseVerb === "Suspend" ? "Suspended · " : "Paused · ") : "";
    const last = run === undefined ? "" : run === null ? "No recent run" : `${RUN_WORD[run.normalized]} ${run.normalized === "running" ? `for ${duration(run.startedAt, null, now) ?? "—"}` : ago(run.startedAt, now)}`;
    return <span className="text-zinc-500">{held}{[last, job.detail].filter(Boolean).join(" · ")}</span>;
  }

  return <div className="mt-6 space-y-5">
    {connections.state === "loading" && <p role="status" className="craft-loading">Checking scheduler connections…</p>}
    {connections.state === "unavailable" && <Notice tone="warning" retryLabel="Retry" onRetry={() => void loadAll()}>Scheduler connections couldn’t be checked.</Notice>}
    {connections.state === "ready" && connected.length === 0 && <div className="rounded-2xl border border-white/10 bg-white/4 p-6">
      <h2 className="text-sm font-medium">Connect a batch scheduler</h2>
      <p className="mt-2 max-w-2xl text-xs leading-5 text-zinc-500">Besides Airflow, V19 works with {BATCH_SCHEDULERS.map((s) => s.label).join(", ")}. An owner or admin connects them in Apps &amp; Skills → Batch schedulers; their jobs and runs then appear here, failures first, and you can run, pause and resume them, or stop a stuck run, with a recorded reason.</p>
    </div>}

    {connected.length > 0 && <>
      <section aria-labelledby="sched-attention" className="space-y-2">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 id="sched-attention" className="text-sm font-medium">{attention.length > 0 ? `Needs attention (${attention.length})` : "Across your schedulers"}</h2>
          <div className="flex items-center gap-2 text-xs text-zinc-500">
            <span aria-live="polite">{updatedAt ? `Updated ${ago(new Date(updatedAt).toISOString(), now)} · refreshes every minute` : "Reading…"}</span>
            <button type="button" aria-label="Refresh schedulers" className="btn-secondary btn-quiet" onClick={() => void loadAll(true)}><RefreshCw className="h-3.5 w-3.5" /></button>
          </div>
        </div>
        {attention.length === 0 && totals.jobs > 0 && <p className="rounded-xl border border-white/[0.07] bg-white/[0.018] px-4 py-3 text-xs text-zinc-300">
          <Dot state={totals.known ? "succeeded" : null} className="mr-2 align-middle" />
          {totals.known ? `No failed latest runs across ${totals.jobs} job${totals.jobs === 1 ? "" : "s"} on ${ready.length} scheduler${ready.length === 1 ? "" : "s"}${totals.running ? `; ${totals.running} running now` : ""}.` : `${totals.jobs} job${totals.jobs === 1 ? "" : "s"} on ${ready.length} scheduler${ready.length === 1 ? "" : "s"}. Their latest run states couldn’t be read, so open a job to see its runs.`}
        </p>}
        {attention.length > 0 && <ul className="grid gap-2 md:grid-cols-2">
          {attention.slice(0, 6).map(({ provider: p, actionsEnabled, job }) => <li key={key(p, job.id)} className="flex flex-wrap items-center gap-3 rounded-xl border border-rose-400/20 bg-rose-400/[0.04] px-3 py-2.5">
            <Dot state={job.lastRun?.normalized ?? null} />
            <button type="button" className="min-w-0 flex-1 text-left" onClick={() => pick(p, job, true)} aria-label={`See runs for ${job.name}`}>
              <span className="block truncate text-sm text-zinc-100">{job.name}</span>
              <span className="block truncate text-xs text-zinc-400">{batchSchedulerInfo(p).label} · {job.lastRun ? `${RUN_WORD[job.lastRun.normalized]} ${ago(job.lastRun.startedAt, now)}` : ""}</span>
            </button>
            {pending[key(p, job.id)] || flash[key(p, job.id)] ? <span className="w-full text-xs">{status(p, job)}</span> : actions(p, job, actionsEnabled, "Run again")}
          </li>)}
          {attention.length > 6 && <li className="self-center px-3 text-xs text-zinc-500">+{attention.length - 6} more, listed first under each scheduler below.</li>}
        </ul>}
      </section>

      <section aria-labelledby="sched-jobs" className="grid gap-4 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,0.9fr)]">
        <div className="min-w-0 rounded-2xl border border-white/[0.07] bg-white/[0.018] p-4">
          <h2 id="sched-jobs" className="sr-only">Jobs</h2>
          <div role="group" aria-label="Scheduler" className="flex flex-wrap gap-1.5">
            {connected.map((c) => {
              const l = jobsBy[c.provider]; const n = l?.state === "ready" ? l.data.jobs.length : null;
              const bad = l?.state === "ready" ? l.data.jobs.filter((j) => j.lastRun?.normalized === "failed" || j.lastRun?.normalized === "unknown").length : 0;
              return <button key={c.provider} type="button" aria-pressed={provider === c.provider} onClick={() => { setProvider(c.provider); setQuery(""); }}
                className={`min-h-8 rounded-full border px-3 text-xs ${provider === c.provider ? "border-white/25 bg-white/10 text-zinc-100" : "border-white/10 text-zinc-400 hover:text-zinc-200"}`}>
                {batchSchedulerInfo(c.provider).label}{n !== null && <span className="ml-1.5 text-zinc-500">{n}</span>}{bad > 0 && <span className="ml-1.5 rounded-full bg-rose-400/15 px-1.5 text-rose-300" aria-label={`${bad} need attention`}>{bad}</span>}
              </button>;
            })}
          </div>
          {current?.state === "ready" && current.data.jobs.length > 8 && <label className="mt-3 flex items-center gap-2 rounded-lg border border-white/10 bg-black/20 px-2.5">
            <Search aria-hidden className="h-3.5 w-3.5 text-zinc-500" /><span className="sr-only">Find a {info?.jobNoun}</span>
            <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={`Find a ${info?.jobNoun ?? "job"}`} className="min-h-8 w-full bg-transparent text-xs outline-none" />
          </label>}
          {(!current || current.state === "loading") && <p role="status" className="craft-loading mt-4">Reading {info?.jobNoun ?? "job"}s…</p>}
          {current?.state === "unavailable" && <Notice tone="warning" className="mt-4" retryLabel="Retry" onRetry={() => provider && void loadJobs(provider)}>{humanError(current.error, "Jobs couldn’t be read from the scheduler. Check the connection and try again.")}</Notice>}
          {current?.state === "ready" && !current.data.actionsEnabled && <p className="mt-3 text-xs leading-4 text-zinc-500">Read-only connection. An owner or admin can allow run now, {info?.pauseVerb.toLowerCase()} and {info?.resumeVerb.toLowerCase()} in Apps &amp; Skills.</p>}
          {current?.state === "ready" && <p className="mt-2 text-xs leading-4 text-zinc-500">{current.data.pageOnFailure ? `V19 also checks ${info?.label} every 5 minutes with the app closed and pages On-call when a ${info?.jobNoun ?? "job"} fails.` : `Failures show here while the app is open. An owner or admin can have V19 page On-call when a ${info?.jobNoun ?? "job"} fails, in Apps & Skills.`}</p>}
          {current?.state === "ready" && current.data.jobs.length === 0 && <p className="craft-empty-line mt-4">No {info?.jobNoun}s found on the first page.</p>}
          {current?.state === "ready" && current.data.jobs.length > 0 && shown.length === 0 && <p className="craft-empty-line mt-4">No {info?.jobNoun} matches “{query}”.</p>}
          {current?.state === "ready" && provider && shown.length > 0 && <ul className="mt-3 divide-y divide-white/[0.06]">
            {shown.map((job) => { const k = key(provider, job.id); return <li key={job.id} className={`flex flex-wrap items-center gap-3 rounded-lg px-1 py-2.5 ${pickedKey === k ? "bg-white/[0.04]" : ""}`}>
              <Dot state={job.lastRun?.normalized ?? null} className="ml-1" />
              <button type="button" aria-pressed={pickedKey === k} onClick={() => pick(provider, job)} className={`min-w-0 flex-1 text-left ${pickedKey === k ? "text-zinc-100" : "text-zinc-300"}`}>
                <span className="block truncate text-sm">{job.name}</span>
                <span className="block truncate text-xs">{status(provider, job)}</span>
              </button>
              {actions(provider, job, current.data.actionsEnabled)}
            </li>; })}
          </ul>}
        </div>

        <div ref={runsPanel} className="min-w-0 rounded-2xl border border-white/[0.07] bg-white/[0.018] p-4" aria-live="polite">
          <h2 className="text-sm font-medium">{picked ? <>Runs · <span className="text-zinc-300">{picked.job.name}</span></> : "Runs"}</h2>
          {!picked && <p className="craft-empty-line mt-4">Choose a {info?.jobNoun ?? "job"} to see its latest runs.</p>}
          {picked && runs?.state === "loading" && <p role="status" className="craft-loading mt-4">Reading runs…</p>}
          {picked && runs?.state === "unavailable" && <Notice tone="warning" className="mt-4" retryLabel="Retry" onRetry={() => void loadRuns(picked.provider, picked.job.id)}>{humanError(runs.error, "Runs couldn’t be read. Try again.")}</Notice>}
          {picked && runs?.state === "ready" && runs.data.length === 0 && <p className="craft-empty-line mt-4">No runs yet.</p>}
          {picked && runs?.state === "ready" && runs.data.length > 0 && <RunHistory runs={runs.data} now={now} onStop={(() => { const c = jobsBy[picked.provider]; return c?.state === "ready" && c.data.actionsEnabled; })() && !pending[key(picked.provider, picked.job.id)] ? (run) => setReview({ provider: picked.provider, job: picked.job, action: "cancel", run }) : undefined} />}
        </div>
      </section>
    </>}

    <section aria-labelledby="sched-evidence" className="rounded-2xl border border-white/[0.07] bg-white/[0.018] p-4">
      <h2 id="sched-evidence" className="text-sm font-medium">Recent actions</h2>
      <p className="mt-1 text-xs text-zinc-500">Every run now, pause, resume and stopped run across Airflow and your schedulers: who, why and what happened. The record is written before the scheduler is called.</p>
      {evidence.state === "loading" && <p role="status" className="craft-loading mt-3">Loading recent actions…</p>}
      {evidence.state === "unavailable" && <Notice tone="warning" className="mt-3" onRetry={() => void loadEvidence()}>Recent actions couldn’t be read.</Notice>}
      {evidence.state === "ready" && evidence.data.length === 0 && <p className="craft-empty-line mt-3">No batch actions yet.</p>}
      {evidence.state === "ready" && evidence.data.length > 0 && <ul className="mt-3 divide-y divide-white/[0.06]">
        {evidence.data.map((e) => <li key={e.id} className="grid gap-1 py-2 text-xs sm:grid-cols-[6rem_minmax(0,1fr)_8rem]">
          <span className="text-zinc-500" title={new Date(e.at).toLocaleString()}>{ago(e.at, now)}</span>
          <span className="min-w-0 text-zinc-300"><span className="text-zinc-100">{ACTION_WORD[e.action] ?? "Action"}</span> · {e.providerLabel} · <span className="break-all">{e.jobId}</span>{e.action === "cancel" && e.runId ? <span className="text-zinc-500"> · run {e.runId}</span> : null}{e.actor ? ` · ${e.actor}` : ""}{e.reason ? <span className="block text-zinc-500">“{e.reason}”</span> : null}</span>
          <span className={RESULT_TONE[e.status]}>{RESULT_LABEL[e.status]}{e.status === "unknown" && <span className="block text-zinc-500">Check the scheduler before trying again</span>}</span>
        </li>)}
      </ul>}
    </section>

    {review && <DesktopDialog label={`${actionVerb(review.provider, review.action)} ${review.job.name}`} busy={false} onClose={() => { setReview(null); setReason(""); }}>
      {(() => { const s = batchSchedulerInfo(review.provider); const p = review.provider; return <>
        <h2 className="text-sm font-semibold">{review.action === "trigger" ? `Run ${review.job.name} now?` : review.action === "cancel" ? `Stop this run of ${review.job.name}?` : `${review.action === "pause" ? s.pauseVerb : s.resumeVerb} ${review.job.name}?`}</h2>
        <p className="mt-2 text-xs leading-5 text-zinc-400">{review.action === "cancel"
          ? `${STOP_EFFECT[p]} Work the run already did is not undone, and the ${s.jobNoun}'s schedule is unchanged.${review.run ? ` Run ${review.run.id}: ${RUN_WORD[review.run.normalized].toLowerCase()}, started ${ago(review.run.startedAt, now)}.` : ""}`
          : review.action === "trigger"
          ? `Starts one real run on ${s.label} with the ${s.jobNoun}'s own stored definition. V19 sends no parameters. Its tasks may change external systems.`
          : review.action === "pause"
            ? (p === "control_m" ? "Holds the job's latest run that hasn't ended. Control-M won't start it until it is freed." : `Stops ${s.label} from starting new scheduled runs. Runs already going keep going.`)
            : (p === "control_m" ? "Frees the job's held run so Control-M can start it." : `Lets ${s.label} start scheduled runs again.`)}</p>
        {review.job.lastRun?.normalized === "failed" && review.action === "trigger" && <p className="mt-2 text-xs leading-5 text-zinc-400">Its latest run failed {ago(review.job.lastRun.startedAt, now)}. Make sure whatever caused that is fixed first.</p>}
        <label htmlFor="sched-reason" className="mt-4 block text-xs text-zinc-400">Reason (recorded as evidence)</label>
        <textarea id="sched-reason" autoFocus value={reason} onChange={(e) => setReason(e.target.value)} rows={3} maxLength={500} placeholder={review.action === "cancel" ? "e.g. Stuck for 3 hours on the upstream export, see INC-1234" : "e.g. Re-run after the upstream data fix in INC-1234"} className="mt-1 w-full rounded-lg border border-white/10 bg-black/30 px-3 py-2 text-sm" />
        <div className="mt-4 flex justify-end gap-2">
          <button type="button" className="btn-secondary" onClick={() => { setReview(null); setReason(""); }}>Cancel</button>
          <button type="button" className="btn-primary" disabled={reason.trim().length < 3} onClick={() => void confirm()}>{actionVerb(p, review.action)}</button>
        </div>
      </>; })()}
    </DesktopDialog>}
  </div>;
}

/** The last runs as a strip (oldest → newest) plus a plain list with how long each took. */
function RunHistory({ runs, now, onStop }: { runs: BatchSchedulerRun[]; now: number; onStop?: (run: BatchSchedulerRun) => void }) {
  const ended = runs.filter((r) => r.normalized === "succeeded" || r.normalized === "failed");
  const ok = ended.filter((r) => r.normalized === "succeeded").length;
  return <div className="mt-3">
    <div className="flex items-end gap-1" role="img" aria-label={`Last ${runs.length} runs, oldest to newest: ${runs.slice().reverse().map((r) => RUN_WORD[r.normalized]).join(", ")}`}>
      {runs.slice().reverse().map((r) => <span key={r.id} title={`${RUN_WORD[r.normalized]} · ${ago(r.startedAt, now)}`} className={`h-6 w-2 rounded-sm ${RUN_DOT[r.normalized]} ${r.normalized === "running" ? "animate-pulse" : ""} opacity-90`} />)}
    </div>
    {ended.length > 0 && <p className="mt-2 text-xs text-zinc-400">{ok} of the last {ended.length} finished run{ended.length === 1 ? "" : "s"} succeeded.</p>}
    <ul className="mt-3 divide-y divide-white/[0.06]">
      {runs.map((r) => { const d = duration(r.startedAt, r.endedAt, now); return <li key={r.id} className="flex items-center gap-2.5 py-1.5 text-xs">
        <Dot state={r.normalized} />
        <span className="w-28 shrink-0 text-zinc-200">{r.state}</span>
        <span className="min-w-0 flex-1 truncate text-zinc-500">{ago(r.startedAt, now)}{d ? ` · ${r.normalized === "running" ? "running for " : ""}${d}` : ""}</span>
        <span className="max-w-[9rem] truncate font-mono text-zinc-600" title={r.id}>{r.id}</span>
        {onStop && (r.normalized === "running" || r.normalized === "queued") && <button type="button" className="btn-secondary btn-quiet text-xs" aria-label={`Stop run ${r.id}`} onClick={() => onStop(r)}><Square className="mr-1 inline h-3 w-3" />Stop</button>}
      </li>; })}
    </ul>
  </div>;
}
