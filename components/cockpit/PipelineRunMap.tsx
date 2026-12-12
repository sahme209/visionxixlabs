"use client";
import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from "react";
import Link from "next/link";
import { EmptyFigure } from "./EmptyFigure";
import { StatusDot } from "./StatusDot";
import { RunsPulse } from "./RunsPulse";
import { PipelineFlight } from "./PipelineFlight";
import { layersAvailable } from "@/lib/pipelineRuns/layersScene";
import { rememberRepository, rememberedRepository, repositoryChoiceNote } from "@/lib/pipelineRuns/repositoryMemory";
import type { RepositoryChoiceReason } from "@/lib/pipelineRuns/repositoryMemory";
import type { StatusTone } from "@/lib/cockpit/statusTone";
import type { EvidenceKind, RunAction, RunAnnotation, RunEvidence, RunGate, RunGraph, RunJob, RunListItem, RunNode, RunNodeStatus, RunStep } from "@/lib/pipelineRuns/runGraph";
import type { JobLog } from "@/lib/pipelineRuns/logTail";

/**
 * Live pipeline run map for the cockpit. Builds keep running in GitHub Actions; this
 * reads the run through the workspace's V19 GitHub App and lets owners and admins decide
 * gated stages, re-run or cancel the run here instead of on GitHub's page. Each stage is
 * compared with recent successful runs. Every job opens to its steps, each step to its
 * own log (refreshed while it runs), with the reason a job is still waiting, the errors
 * and warnings GitHub attached, and a re-run button per job.
 */

const COL_W = 300;
const NODE_W = 248;
const NODE_H = 52;
const TAB_H = 20;
const GAP_Y = 22;
const PAD = 24;
const JOB_ROW_H = 26;
const EVIDENCE_H = 22;
const POLL_MS = 5000;

const TONE: Record<RunNodeStatus, StatusTone> = { pending: "idle", queued: "attention", running: "running", waiting: "attention", success: "success", failed: "failed", cancelled: "idle", skipped: "idle" };
const LABEL: Record<RunNodeStatus, string> = { pending: "Not started", queued: "Queued", running: "Running", waiting: "Waiting for approval", success: "Succeeded", failed: "Failed", cancelled: "Cancelled", skipped: "Skipped" };
const LIVE = new Set<RunNodeStatus>(["pending", "queued", "running", "waiting"]);
const ERRORS: Record<string, string> = {
  github_not_connected: "Connect the V19 GitHub App to this workspace to see runs.",
  github_token_unavailable: "GitHub did not issue a token for this repository. Check the V19 App still has access to it.",
  github_unavailable: "GitHub did not answer. The map will try again.",
  repository_not_in_workspace: "That repository is not connected to this workspace.",
  run_not_found: "GitHub has no such run for this repository.",
  workspace_admin_required: "Only workspace owners and admins can approve or reject stages.",
  note_required: "Say why you are rejecting, so whoever started the run knows what to fix.",
  self_approval_forbidden: "You created the key this pipeline uses, so another owner or admin must decide.",
  self_approval_team_recently_changed: "The team changed in the last 24 hours, so another owner or admin must decide.",
  second_approver_must_differ: "This stage needs two different approvers. Someone else must give the second approval.",
  not_pending: "This gate was already decided. The map has been refreshed.",
  expired: "This approval request expired. The run will need to ask again.",
  gate_not_in_run: "That gate does not belong to this run.",
  v19_not_protection_rule: "GitHub only accepts V19's answer once the V19 App is a deployment protection rule on this environment.",
  environment_busy: "Another deploy holds this environment. Approve this run when it's its turn.",
  deploy_slot_required: "This environment takes deploys only in a booked slot, and no open slot covers this run. Book one that names this repository, or your own, in the desktop app (Deployments → Calendar), then approve.",
  deploy_slots_unavailable: "V19 couldn't read the deploy calendar to check for a booked slot, so the run wasn't approved. Try again in a moment.",
  run_still_running: "The run is still going. Cancel it first, or wait for it to finish.",
  run_already_finished: "The run already finished. The map has been refreshed.",
  v19_cannot_control_runs: "GitHub refused. The V19 GitHub App needs Actions read and write access on this repository.",
  job_not_in_run: "That job does not belong to this run.",
  log_unavailable: "GitHub no longer keeps this log (logs expire after the repository's retention period).",
  step_not_in_job: "That step does not belong to this job.",
  step_not_started: "This step has not started yet.",
};

const ACTION_LABEL: Record<RunAction, { idle: string; confirm: string; busy: string; done: string }> = {
  rerun_failed: { idle: "Re-run failed jobs", confirm: "Confirm re-run of failed jobs", busy: "Starting…", done: "Failed jobs are running again." },
  rerun: { idle: "Re-run all jobs", confirm: "Confirm re-run of all jobs", busy: "Starting…", done: "Every job is running again." },
  cancel: { idle: "Cancel run", confirm: "Confirm cancel", busy: "Cancelling…", done: "Cancel requested. GitHub stops the run in a few seconds." },
};

const EVIDENCE_LABEL: Record<EvidenceKind, string> = { tests: "Tests", scan: "Scan", sbom: "SBOM", signature: "Signed", provenance: "Provenance" };
const EVIDENCE_TONE: Record<RunEvidence["state"], string> = {
  passed: "border-emerald-400/25 text-emerald-200",
  failed: "border-rose-400/35 text-rose-200",
  running: "border-sky-400/30 text-sky-200",
  pending: "border-white/10 text-zinc-400",
};
const EVIDENCE_WORD: Record<RunEvidence["state"], string> = { passed: "passed", failed: "failed", running: "running", pending: "not run yet" };

function EvidenceChips({ items, compact = false }: { items: RunEvidence[]; compact?: boolean }) {
  return (
    <span className="flex flex-wrap gap-1">
      {items.map((e) => (
        <span key={e.kind} title={`${EVIDENCE_LABEL[e.kind]} ${EVIDENCE_WORD[e.state]} (${e.source})`} className={`inline-flex items-center gap-1 rounded border px-1.5 ${compact ? "text-[12px] leading-4" : "text-[12px] leading-5"} ${EVIDENCE_TONE[e.state]}`}>
          {e.state === "passed" ? "✓" : e.state === "failed" ? "✕" : "•"} {EVIDENCE_LABEL[e.kind]}
        </span>
      ))}
    </span>
  );
}

function formatBytes(n: number | null): string {
  if (n === null) return "";
  if (n < 1024) return `${n} B`;
  if (n < 1024 ** 2) return `${(n / 1024).toFixed(1)} KB`;
  if (n < 1024 ** 3) return `${(n / 1024 ** 2).toFixed(1)} MB`;
  return `${(n / 1024 ** 3).toFixed(2)} GB`;
}

export function formatDuration(ms: number | null | undefined): string {
  if (ms === null || ms === undefined) return "–";
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ${s % 60}s`;
  return `${Math.floor(m / 60)}h ${m % 60}m`;
}

function ago(iso: string | null): string {
  if (!iso) return "";
  const s = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 1000));
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86400)} d ago`;
}

function StatusIcon({ status }: { status: RunNodeStatus }) {
  const base = "h-4 w-4 shrink-0";
  if (status === "success") return <svg aria-hidden viewBox="0 0 16 16" className={`${base} text-emerald-400`}><circle cx="8" cy="8" r="8" fill="currentColor" /><path d="M4.5 8.2l2.3 2.3 4.7-4.8" stroke="#0a0908" strokeWidth="1.8" fill="none" strokeLinecap="round" strokeLinejoin="round" /></svg>;
  if (status === "failed") return <svg aria-hidden viewBox="0 0 16 16" className={`${base} text-rose-400`}><circle cx="8" cy="8" r="8" fill="currentColor" /><path d="M5.5 5.5l5 5m0-5l-5 5" stroke="#0a0908" strokeWidth="1.8" strokeLinecap="round" /></svg>;
  if (status === "running") return <svg aria-hidden viewBox="0 0 16 16" className={`${base} animate-spin text-sky-400 motion-reduce:animate-none`}><circle cx="8" cy="8" r="6.5" stroke="currentColor" strokeOpacity=".25" strokeWidth="2" fill="none" /><path d="M8 1.5a6.5 6.5 0 016.5 6.5" stroke="currentColor" strokeWidth="2" fill="none" strokeLinecap="round" /></svg>;
  if (status === "waiting" || status === "queued") return <svg aria-hidden viewBox="0 0 16 16" className={`${base} text-amber-300`}><circle cx="8" cy="8" r="6.5" stroke="currentColor" strokeWidth="2" fill="none" /><circle cx="8" cy="8" r="2.5" fill="currentColor" /></svg>;
  return <svg aria-hidden viewBox="0 0 16 16" className={`${base} text-zinc-500`}><circle cx="8" cy="8" r="6.5" stroke="currentColor" strokeWidth="1.6" fill="none" /><path d="M4 12L12 4" stroke="currentColor" strokeWidth="1.6" /></svg>;
}

type Load<T> = { kind: "loading" } | { kind: "error"; error: string } | { kind: "ready"; data: T };
type RunList = { repositories: string[]; repository: string | null; chosenBecause?: RepositoryChoiceReason | null; runs: RunListItem[] };
type Fetched<T> = { ok: true; data: T } | { ok: false; error: string };
/** An explicit repository wins; otherwise the server picks from context, told the one last chosen here. */
const listUrl = (repo: string | null) => {
  if (repo) return `/api/control/pipeline-runs?repository=${encodeURIComponent(repo)}`;
  const preferred = rememberedRepository();
  return `/api/control/pipeline-runs${preferred ? `?preferred=${encodeURIComponent(preferred)}` : ""}`;
};
const graphUrl = (repo: string, id: number) => `/api/control/pipeline-runs/${id}?repository=${encodeURIComponent(repo)}`;
async function fetchJson<T>(url: string): Promise<Fetched<T>> {
  try {
    const res = await fetch(url, { cache: "no-store" });
    const body = await res.json();
    return body?.ok ? { ok: true, data: body.data as T } : { ok: false, error: typeof body?.error === "string" ? body.error : "github_unavailable" };
  } catch { return { ok: false, error: "github_unavailable" }; }
}

/** ?repository=owner/repo&run=123 opens a specific run, so a run can be shared as a link. */
function linkedRun(): { repository: string | null; runId: number | null } {
  if (typeof window === "undefined") return { repository: null, runId: null };
  const q = new URLSearchParams(window.location.search);
  const run = q.get("run");
  return { repository: q.get("repository"), runId: run && /^[1-9]\d{0,19}$/.test(run) ? Number(run) : null };
}

export function PipelineRunMap({ canDecide }: { canDecide: boolean }) {
  const [linked] = useState(linkedRun);
  const [list, setList] = useState<Load<RunList>>({ kind: "loading" });
  const [repository, setRepository] = useState<string | null>(null);
  const [runId, setRunId] = useState<number | null>(() => linked.runId);
  const [graph, setGraph] = useState<{ key: string; load: Load<RunGraph> } | null>(null);
  const [selected, setSelected] = useState<{ key: string; id: string } | null>(null);

  const applyList = useCallback((result: Fetched<RunList>) => {
    if (!result.ok) { setList({ kind: "error", error: result.error }); return; }
    setList({ kind: "ready", data: result.data });
    setRepository(result.data.repository);
    setRunId((current) => current ?? (result.data.runs.find((r) => LIVE.has(r.status)) ?? result.data.runs[0])?.id ?? null);
  }, []);
  const applyGraph = useCallback((key: string, result: Fetched<RunGraph>) => {
    // A failed background refresh keeps the last good map instead of blanking it.
    setGraph((prev) => result.ok ? { key, load: { kind: "ready", data: result.data } } : prev && prev.key === key && prev.load.kind === "ready" ? prev : { key, load: { kind: "error", error: result.error } });
  }, []);
  const reloadList = useCallback((repo: string | null) => { void fetchJson<RunList>(listUrl(repo)).then(applyList); }, [applyList]);
  const reloadGraph = useCallback((repo: string, id: number) => { void fetchJson<RunGraph>(graphUrl(repo, id)).then((r) => applyGraph(`${repo}#${id}`, r)); }, [applyGraph]);

  useEffect(() => {
    let alive = true;
    void fetchJson<RunList>(listUrl(linked.repository)).then((r) => { if (alive) applyList(r); });
    return () => { alive = false; };
  }, [applyList, linked]);
  useEffect(() => {
    if (!repository || !runId || typeof window === "undefined") return;
    const url = new URL(window.location.href);
    url.searchParams.set("repository", repository);
    url.searchParams.set("run", String(runId));
    window.history.replaceState(window.history.state, "", url);
  }, [repository, runId]);
  const currentKey = repository && runId ? `${repository}#${runId}` : null;
  useEffect(() => {
    if (!repository || !runId) return;
    let alive = true;
    void fetchJson<RunGraph>(graphUrl(repository, runId)).then((r) => { if (alive) applyGraph(`${repository}#${runId}`, r); });
    return () => { alive = false; };
  }, [repository, runId, applyGraph]);
  const view: Load<RunGraph> | null = currentKey ? (graph?.key === currentKey ? graph.load : { kind: "loading" }) : null;
  const selectedId = selected && selected.key === currentKey ? selected.id : null;

  // Live: poll while the run can still change; skip while the tab is hidden.
  const live = view?.kind === "ready" && LIVE.has(view.data.run.status);
  useEffect(() => {
    if (!live || !repository || !runId) return;
    const timer = setInterval(() => { if (document.visibilityState === "visible") reloadGraph(repository, runId); }, POLL_MS);
    return () => clearInterval(timer);
  }, [live, repository, runId, reloadGraph]);

  if (list.kind === "loading") return <RunsSkeleton />;
  if (list.kind === "error") return (
    <div role="alert" className="cockpit-notice mt-6">
      <p>{ERRORS[list.error] ?? "Runs could not be loaded."}</p>
      <button type="button" className="cockpit-btn cockpit-btn-sm" onClick={() => { setList({ kind: "loading" }); reloadList(linked.repository); }}>Try again</button>
    </div>
  );
  if (!list.data.repositories.length) return (
    <EmptyRuns title="No repositories connected yet" action={<Link className="cockpit-empty-action" href="/control/integrations">Connect GitHub in Integrations</Link>}>
      Connect the V19 GitHub App and every workflow run shows up here live, stage by stage.
    </EmptyRuns>
  );

  return (
    <div className="mt-6 space-y-4">
      <div className="flex flex-wrap items-end gap-3">
        {list.data.repositories.length > 1
          ? <label className="grid gap-1 text-[12px] text-zinc-500">Repository
              <select className="min-h-9 rounded-md border border-white/10 bg-[#111] px-2 text-sm text-zinc-100" value={repository ?? ""} onChange={(e) => { rememberRepository(e.target.value); setRunId(null); reloadList(e.target.value); }}>
                {list.data.repositories.map((r) => <option key={r} value={r}>{r}</option>)}
              </select>
              {repositoryChoiceNote(list.data.chosenBecause) && <span className="text-[12px] text-zinc-500">{repositoryChoiceNote(list.data.chosenBecause)}</span>}
            </label>
          : <div className="grid gap-1 text-[12px] text-zinc-500">Repository<span className="flex min-h-9 items-center font-mono text-sm text-zinc-200">{repository}</span></div>}
        {(list.data.runs.length > 0 || runId) && <label className="grid min-w-[18rem] flex-1 gap-1 text-[12px] text-zinc-500">Run
          <select className="min-h-9 rounded-md border border-white/10 bg-[#111] px-2 text-sm text-zinc-100" value={runId ?? ""} onChange={(e) => setRunId(Number(e.target.value))}>
            {runId && !list.data.runs.some((r) => r.id === runId) && <option value={runId}>{`Run ${runId} (linked)`}</option>}
            {list.data.runs.map((r) => <option key={r.id} value={r.id}>{`${LABEL[r.status]} · ${r.workflowName}${r.runNumber ? ` #${r.runNumber}` : ""} · ${r.title} · ${ago(r.createdAt)}`}</option>)}
          </select>
        </label>}
        <button type="button" className="cockpit-btn cockpit-btn-quiet" onClick={() => { reloadList(repository); if (repository && runId) reloadGraph(repository, runId); }}>Refresh</button>
      </div>
      {list.data.runs.length > 0 && <RunsPulse runs={list.data.runs} selectedId={runId} onOpen={setRunId} />}
      {!list.data.runs.length && <EmptyRuns title="No workflow runs yet">Push a commit or start a workflow in {repository ?? "this repository"} and the run appears here as it starts.</EmptyRuns>}
      {view?.kind === "loading" && <RunSkeleton />}
      {view?.kind === "error" && <div role="alert" className="cockpit-notice"><p>{ERRORS[view.error] ?? "This run could not be read."}</p>{repository && runId && <button type="button" className="cockpit-btn cockpit-btn-sm" onClick={() => reloadGraph(repository, runId)}>Try again</button>}</div>}
      {view?.kind === "ready" && repository && currentKey && <RunView graph={view.data} repository={repository} canDecide={canDecide} selected={selectedId} onSelect={(id) => setSelected(id ? { key: currentKey, id } : null)} onDecided={() => reloadGraph(repository, view.data.run.id)} onRunChanged={() => { reloadList(repository); reloadGraph(repository, view.data.run.id); }} />}
    </div>
  );
}

/** Placeholders shaped like the real page, so nothing jumps when data arrives. */
function RunsSkeleton() {
  return (
    <div role="status" aria-live="polite" className="mt-6 space-y-4 cockpit-skeleton">
      <span className="sr-only">Loading runs…</span>
      <div aria-hidden="true" className="flex flex-wrap gap-3"><i className="h-9 w-56" /><i className="h-9 min-w-[18rem] flex-1" /><i className="h-9 w-20" /></div>
      <div aria-hidden="true" className="cockpit-pulse">{[0, 1, 2, 3].map((k) => <i key={k} className="h-[118px] rounded-xl" />)}</div>
      <RunSkeletonBody />
    </div>
  );
}
function RunSkeleton() {
  return <div role="status" aria-live="polite" className="cockpit-skeleton"><span className="sr-only">Reading the run from GitHub…</span><RunSkeletonBody /></div>;
}
function RunSkeletonBody() {
  return (
    <div aria-hidden="true" className="space-y-4">
      <i className="block h-[66px] rounded-xl" />
      <div className="grid gap-4 lg:grid-cols-[220px_minmax(0,1fr)]">
        <div className="space-y-2">{[0, 1, 2, 3, 4].map((k) => <i key={k} className="block h-8" />)}</div>
        <i className="block h-[260px] rounded-xl" />
      </div>
    </div>
  );
}
function EmptyRuns({ title, action, children }: { title: string; action?: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="cockpit-empty mt-6">
      <EmptyFigure kind={action ? "repositories" : "runs"} />
      <p className="cockpit-empty-title">{title}</p>
      <p className="cockpit-empty-text">{children}</p>
      {action}
    </div>
  );
}

function RunView({ graph, repository, canDecide, selected, onSelect, onDecided, onRunChanged }: { graph: RunGraph; repository: string; canDecide: boolean; selected: string | null; onSelect: (id: string | null) => void; onDecided: () => void; onRunChanged: () => void }) {
  const run = graph.run;
  const [mode, setMode] = useState<RunViewMode>("flight");
  const modes = RUN_VIEW_MODES.filter((m) => m !== "layers" || layersAvailable(graph));
  const [focusJob, setFocusJob] = useState<number | null>(null);
  const selectNode = (id: string | null) => { setFocusJob(null); onSelect(id); };
  const selectJob = (nodeId: string, jobId: number) => { setFocusJob(jobId); onSelect(nodeId); };
  const titleOf = (id: string) => graph.nodes.find((n) => n.id === id)?.title ?? id;
  const pending = [...graph.nodes.flatMap((n) => n.gates.map((g) => ({ gate: g, node: n as RunNode | null }))), ...graph.runGates.map((g) => ({ gate: g, node: null }))].filter((x) => x.gate.state === "pending");
  const node = graph.nodes.find((n) => n.id === selected) ?? null;
  return (
    <section aria-label="Pipeline run" className="space-y-4">
      {canDecide && run.actions.length > 0 && <RunActions actions={run.actions} runId={run.id} repository={repository} onDone={onRunChanged} />}
      <div className="grid gap-px overflow-hidden rounded-xl border border-white/10 bg-white/10 sm:grid-cols-3 lg:grid-cols-6">
        <Stat label="Run" value={<span className="flex items-center gap-2"><StatusIcon status={run.status} />{run.workflowName}{run.runNumber ? ` #${run.runNumber}` : ""}</span>} sub={[`${run.event ?? ""}${run.actor ? ` by ${run.actor}` : ""}`.trim(), run.branch, run.commit?.slice(0, 7)].filter(Boolean).join(" · ")} />
        <Stat label="Status" value={LABEL[run.status]} sub={run.attempt && run.attempt > 1 ? `Attempt ${run.attempt}` : ago(run.createdAt)} />
        <Stat label="Total duration" value={formatDuration(run.durationMs)} sub={run.baselineMs ? `Usually ${formatDuration(run.baselineMs)} · last ${graph.insights.baselineRuns} green runs` : graph.insights.criticalPathMs ? `Critical path ${formatDuration(graph.insights.criticalPathMs)}` : "–"} />
        <Stat label="Machine wait" value={formatDuration(graph.insights.longestQueueMs || null)} sub="Longest wait for a runner" />
        <Stat label="Waiting on people" value={formatDuration(graph.insights.approvalWaitMs || null)} sub={graph.insights.pendingGates ? `${graph.insights.pendingGates} gate${graph.insights.pendingGates === 1 ? "" : "s"} open` : "No open gates"} />
        <Stat label="Artifacts" value={run.artifacts ?? "–"} sub={run.url ? <a className="underline decoration-white/20 hover:decoration-white" href={run.url} target="_blank" rel="noreferrer">Open on GitHub</a> : ""} />
      </div>
      {(run.evidence.length > 0 || graph.insights.annotations.failure + graph.insights.annotations.warning > 0) && (
        <p className="flex flex-wrap items-center gap-2 text-[12px] text-zinc-500">
          {run.evidence.length > 0 && <><span>Evidence from this run</span><EvidenceChips items={run.evidence} /></>}
          {graph.insights.annotations.failure > 0 && <span className="rounded border border-rose-400/35 px-1.5 leading-5 text-rose-200">{graph.insights.annotations.failure} error{graph.insights.annotations.failure === 1 ? "" : "s"}</span>}
          {graph.insights.annotations.warning > 0 && <span className="rounded border border-white/10 px-1.5 leading-5 text-amber-200">{graph.insights.annotations.warning} warning{graph.insights.annotations.warning === 1 ? "" : "s"}</span>}
        </p>
      )}

      {graph.insights.regressions.length > 0 && (
        <p className="rounded-lg border border-white/10 bg-white/4 px-4 py-2.5 text-[12px] leading-5 text-amber-100/90">
          Slower than usual: {graph.insights.regressions.slice(0, 3).map((r, i) => <span key={r.nodeId}>{i ? "; " : ""}<button type="button" className="underline decoration-amber-200/30 hover:decoration-amber-100" onClick={() => selectNode(r.nodeId)}>{titleOf(r.nodeId)}</button> took {formatDuration(r.durationMs)}, usually {formatDuration(r.baselineMs)}</span>)}.
        </p>
      )}

      {pending.map(({ gate, node: n }) => <GateCard key={`${gate.kind}:${gate.requestId ?? gate.environment}`} gate={gate} stage={n?.title ?? null} runId={run.id} repository={repository} canDecide={canDecide} onDecided={onDecided} />)}

      <div className="grid gap-4 lg:grid-cols-[220px_minmax(0,1fr)]">
        <JobList graph={graph} selected={selected} focusJob={focusJob} onSelectJob={selectJob} onSelect={selectNode} />
        <div className="relative min-w-0 overflow-hidden rounded-xl border border-white/10 bg-[#0b0b0b]">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-b border-white/8 px-4 py-2.5 text-[12px] text-zinc-500">
            <span className="font-mono text-zinc-200">{run.workflowPath?.split("/").pop() ?? run.workflowName}</span>
            {run.event && <span>on: {run.event}</span>}
            {mode === "map" && graph.insights.criticalPath.length > 1 && <span><span aria-hidden className="mr-1.5 inline-block h-0.5 w-4 translate-y-[-2px] bg-sky-400" />Critical path</span>}
            {!graph.layoutFromWorkflow && <span>Workflow file unavailable; stages shown in start order.</span>}
            {LIVE.has(run.status) && <span className="text-sky-300">Live · updates every 5s</span>}
            <span role="group" aria-label="View" className="ml-auto inline-flex overflow-hidden rounded-md border border-white/10">
              {modes.map((m) => <button key={m} type="button" aria-pressed={mode === m} title={RUN_VIEW_HINT[m]} onClick={() => setMode(m)} className={`px-2.5 py-1 text-[12px] ${mode === m ? "bg-white/10 text-zinc-100" : "text-zinc-400 hover:text-zinc-200"}`}>{RUN_VIEW_LABEL[m]}</button>)}
            </span>
          </div>
          {mode === "flight" || (mode === "layers" && modes.includes("layers")) ? <PipelineFlight graph={graph} view={mode} selected={selected} onSelect={selectNode} /> : mode === "timeline" ? <div className="overflow-x-auto"><Timeline graph={graph} selected={selected} onSelect={selectNode} /></div> : <Canvas graph={graph} selected={selected} onSelect={selectNode} onSelectJob={selectJob} />}
        </div>
      </div>

      {node && <NodeDetail node={node} graph={graph} focusJob={focusJob} canDecide={canDecide} repository={repository} onClose={() => selectNode(null)} onRunChanged={onRunChanged} />}

      {run.artifactList.length > 0 && (
        <section aria-label="Artifacts" className="rounded-xl border border-white/10 bg-[#0e0e0e] p-4">
          <h2 className="text-sm font-medium text-zinc-100">Artifacts</h2>
          <p className="text-[12px] text-zinc-500">Produced during this run{run.url ? <> · download on <a className="underline decoration-white/20 hover:decoration-white" href={`${run.url}#artifacts`} target="_blank" rel="noreferrer">GitHub</a></> : null}</p>
          <ul className="mt-2 divide-y divide-white/5">
            {run.artifactList.map((a) => <li key={a.name} className="flex items-center gap-3 py-1.5 text-[13px]"><span className={`min-w-0 flex-1 truncate font-mono ${a.expired ? "text-zinc-500 line-through" : "text-zinc-200"}`}>{a.name}</span>{a.expired && <span className="text-[12px] text-zinc-500">expired</span>}<span className="font-mono text-[12px] text-zinc-500">{formatBytes(a.sizeBytes)}</span></li>)}
          </ul>
        </section>
      )}
    </section>
  );
}

type RunViewMode = "flight" | "layers" | "map" | "timeline";
const RUN_VIEW_MODES: RunViewMode[] = ["flight", "layers", "map", "timeline"];
const RUN_VIEW_LABEL: Record<RunViewMode, string> = { flight: "Flight path", layers: "Layers", map: "Stage map", timeline: "Timeline" };
const RUN_VIEW_HINT: Record<RunViewMode, string> = { flight: "The run as one track at true time scale", layers: "The run as one floor per environment", map: "Every stage as a card, with its jobs", timeline: "When each stage ran" };

function Stat({ label, value, sub }: { label: string; value: React.ReactNode; sub?: React.ReactNode }) {
  return <div className="min-w-0 bg-[#0e0e0e] px-4 py-3"><p className="text-[12px] text-zinc-500">{label}</p><p className="mt-1 truncate text-[15px] font-medium text-zinc-100">{value}</p>{sub ? <p className="mt-0.5 truncate text-[12px] text-zinc-500">{sub}</p> : null}</div>;
}

type Placed = { x: number; y: number; h: number };

/** Positions per column with each stage's own height, so an expanded matrix pushes only its column down. */
function placeNodes(graph: RunGraph, expanded: Set<string>): { pos: Map<string, Placed>; width: number; height: number } {
  const pos = new Map<string, Placed>();
  const byColumn = new Map<number, RunNode[]>();
  for (const n of graph.nodes) byColumn.set(n.column, [...(byColumn.get(n.column) ?? []), n]);
  let height = 0;
  for (const [column, nodes] of byColumn) {
    let y = PAD + TAB_H;
    for (const n of [...nodes].sort((a, b) => a.row - b.row)) {
      const h = NODE_H + (n.evidence.length ? EVIDENCE_H : 0) + (expanded.has(n.id) ? n.jobs.length * JOB_ROW_H + 8 : 0);
      pos.set(n.id, { x: PAD + column * COL_W, y, h });
      y += h + GAP_Y + TAB_H;
      height = Math.max(height, y);
    }
  }
  const cols = Math.max(1, ...graph.nodes.map((n) => n.column + 1));
  return { pos, width: PAD * 2 + (cols - 1) * COL_W + NODE_W, height: Math.max(height - GAP_Y - TAB_H + PAD + 36, 140) };
}

const GATE_TAB: Record<RunGate["state"], string> = { pending: "border-white/10 bg-white/4 text-amber-100", approved: "border-emerald-400/40 bg-emerald-400/10 text-emerald-100", rejected: "border-rose-400/45 bg-rose-400/10 text-rose-100", expired: "border-white/15 bg-white/5 text-zinc-300", other: "border-white/15 bg-white/5 text-zinc-300" };
const GATE_WORD: Record<RunGate["state"], string> = { pending: "waiting", approved: "approved", rejected: "rejected", expired: "expired", other: "" };

const MIN_ZOOM = 0.3;
const MIN_BOX_H = 180;
const MAX_BOX_H = 620;
const ZOOM_BAR_H = 56;

/** Width of an element, kept current as the window or panel resizes. */
function useElementWidth(ref: RefObject<HTMLElement | null>): number {
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const update = () => setWidth(el.clientWidth);
    update();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => observer.disconnect();
  }, [ref]);
  return width;
}

function Canvas({ graph, selected, onSelect, onSelectJob }: { graph: RunGraph; selected: string | null; onSelect: (id: string | null) => void; onSelectJob: (nodeId: string, jobId: number) => void }) {
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());
  // null = follow the panel: the whole map fits its width, centred. +/- switch to a fixed zoom.
  const [manualZoom, setManualZoom] = useState<number | null>(null);
  const frame = useRef<HTMLDivElement>(null);
  const frameWidth = useElementWidth(frame);
  const { pos, width, height } = useMemo(() => placeNodes(graph, expanded), [graph, expanded]);
  const critical = useMemo(() => {
    const path = graph.insights.criticalPath;
    return new Set(path.slice(1).map((id, i) => `${path[i]}>${id}`));
  }, [graph.insights.criticalPath]);
  const toggle = (id: string) => setExpanded((cur) => { const next = new Set(cur); if (next.has(id)) next.delete(id); else next.add(id); return next; });
  const fitZoom = frameWidth > 0 ? Math.max(MIN_ZOOM, Math.min(1, (frameWidth - 24) / width)) : 1;
  const zoom = manualZoom ?? fitZoom;
  const fit = () => setManualZoom(null);
  const zoomBy = (d: number) => setManualZoom((z) => Math.round(Math.max(MIN_ZOOM, Math.min(1.6, (z ?? fitZoom) + d)) * 10) / 10);
  // The box keeps the fitted height whatever the zoom, so the controls stay in the bottom-right corner.
  const boxHeight = Math.round(Math.min(MAX_BOX_H, Math.max(MIN_BOX_H, height * fitZoom + ZOOM_BAR_H)));
  return (
    <div className="relative">
      <div ref={frame} className="overflow-auto pt-3" style={{ height: boxHeight }}>
        <div className="mx-auto" style={{ width: width * zoom, height: height * zoom }}>
          <div className="relative origin-top-left" style={{ width, height, transform: zoom === 1 ? undefined : `scale(${zoom})` }}>
            <svg aria-hidden className="absolute inset-0" width={width} height={height}>
              {graph.edges.map((e) => {
                const a = pos.get(e.from); const b = pos.get(e.to);
                if (!a || !b) return null;
                const x1 = a.x + NODE_W, y1 = a.y + NODE_H / 2, x2 = b.x, y2 = b.y + NODE_H / 2, mid = (x1 + x2) / 2;
                const hot = critical.has(`${e.from}>${e.to}`);
                return (
                  <g key={`${e.from}>${e.to}`}>
                    <path d={`M${x1} ${y1} C${mid} ${y1} ${mid} ${y2} ${x2} ${y2}`} fill="none" stroke={hot ? "#38bdf8" : "rgba(255,255,255,.18)"} strokeWidth={hot ? 1.75 : 1.25} />
                    <circle cx={x1} cy={y1} r={3} fill="#0b0b0b" stroke={hot ? "#38bdf8" : "rgba(255,255,255,.35)"} />
                    <circle cx={x2} cy={y2} r={3} fill="#0b0b0b" stroke={hot ? "#38bdf8" : "rgba(255,255,255,.35)"} />
                  </g>
                );
              })}
            </svg>
            {graph.nodes.map((n) => <StageNode key={n.id} node={n} at={pos.get(n.id)!} graph={graph} selected={selected === n.id} expanded={expanded.has(n.id)} onSelect={onSelect} onSelectJob={onSelectJob} onToggle={() => toggle(n.id)} />)}
          </div>
        </div>
      </div>
      <div role="group" aria-label="Zoom" className="absolute bottom-3 right-3 flex overflow-hidden rounded-md border border-white/10 bg-[#141414] text-zinc-300">
        <button type="button" aria-label="Fit to view" title="Fit to view" onClick={fit} className="px-2 py-1 text-[12px] hover:bg-white/5">⤢</button>
        <button type="button" aria-label="Zoom out" title="Zoom out" onClick={() => zoomBy(-0.1)} className="cockpit-btn cockpit-btn-sm">−</button>
        <button type="button" aria-label="Zoom in" title="Zoom in" onClick={() => zoomBy(0.1)} className="cockpit-btn cockpit-btn-sm">+</button>
      </div>
    </div>
  );
}

function StageNode({ node: n, at, graph, selected, expanded, onSelect, onSelectJob, onToggle }: { node: RunNode; at: Placed; graph: RunGraph; selected: boolean; expanded: boolean; onSelect: (id: string | null) => void; onSelectJob: (nodeId: string, jobId: number) => void; onToggle: () => void }) {
  const done = n.jobs.filter((j) => j.status === "success" || j.status === "skipped" || j.status === "failed" || j.status === "cancelled").length;
  const gate = n.gates.find((g) => g.state === "pending") ?? n.gates[n.gates.length - 1];
  const slower = graph.insights.regressions.find((r) => r.nodeId === n.id);
  const pendingGate = gate?.state === "pending";
  const group = n.jobs.length > 1;
  const waiting = n.jobs.find((j) => j.waitReason && (j.status === "queued" || j.status === "waiting"))?.waitReason ?? (n.jobs.length ? null : n.waitReason);
  const now = !group && n.status === "running" ? n.jobs[0]?.currentStep ?? null : null;
  return (
    <div className={`absolute rounded-lg border bg-[#141414] transition ${selected ? "border-white/45" : pendingGate ? "border-white/10" : n.status === "failed" ? "border-rose-400/45" : "border-white/10 hover:border-white/25"} ${n.status === "skipped" || n.status === "pending" ? "opacity-70" : ""}`} style={{ left: at.x, top: at.y, width: NODE_W, height: at.h }}>
      {gate ? (
        <span className={`absolute -top-[20px] left-2 flex h-5 max-w-[92%] items-center gap-1 truncate rounded-t-md border border-b-0 px-2 text-[12px] font-medium ${GATE_TAB[gate.state]}`}>
          <svg aria-hidden viewBox="0 0 16 16" className="h-3 w-3 shrink-0"><path d="M8 1l5.5 2v4.2c0 3.4-2.3 6.3-5.5 7.3-3.2-1-5.5-3.9-5.5-7.3V3z" fill="none" stroke="currentColor" strokeWidth="1.5" /></svg>
          {gate.kind === "v19_approval" ? "V19 approval" : "Environment"} · {gate.environment}{GATE_WORD[gate.state] ? ` · ${GATE_WORD[gate.state]}` : ""}
        </span>
      ) : group ? (
        <span className="absolute -top-[20px] left-2 flex h-5 max-w-[92%] items-center truncate rounded-t-md border border-b-0 border-white/10 bg-[#141414] px-2 text-[12px] font-medium text-zinc-300">Matrix: {n.group ? `${n.group.title} / ` : ""}{n.title}</span>
      ) : n.group ? (
        <span title={`Runs inside the reusable workflow ${n.group.workflow}`} className="absolute -top-[20px] left-2 flex h-5 max-w-[92%] items-center gap-1 truncate rounded-t-md border border-b-0 border-white/10 bg-[#141414] px-2 text-[12px] font-medium text-zinc-400">
          <svg aria-hidden viewBox="0 0 16 16" className="h-3 w-3 shrink-0"><path d="M4 2v7a3 3 0 003 3h5m-2.5-2.5L12 12l-2.5 2.5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" /></svg>
          {n.group.title}
        </span>
      ) : null}
      <button type="button" onClick={() => onSelect(selected ? null : n.id)} aria-pressed={selected}
        aria-label={`${n.group ? `${n.group.title} / ` : ""}${n.title}: ${LABEL[n.status]}${waiting ? `, ${waiting}` : ""}${n.durationMs ? `, ${formatDuration(n.durationMs)}` : ""}${slower ? `, ${formatDuration(slower.deltaMs)} slower than usual` : ""}${pendingGate ? ", waiting for approval" : ""}`}
        className="flex w-full flex-col justify-center rounded-lg px-3 text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-sky-400" style={{ height: NODE_H }}>
        <span className="flex w-full items-center gap-2">
          <StatusIcon status={n.status} />
          <span className="min-w-0 flex-1 truncate text-[13px] font-medium text-zinc-100" title={n.title}>{group ? `${done}/${n.jobs.length} jobs completed` : n.title}</span>
          <span className={`shrink-0 font-mono text-[12px] ${slower ? "text-amber-200" : "text-zinc-500"}`} title={n.baselineMs ? `Usually ${formatDuration(n.baselineMs)}` : undefined}>{formatDuration(n.durationMs)}</span>
        </span>
        <span className={`mt-0.5 truncate pl-6 text-[12px] text-zinc-500 ${group ? "pr-20" : ""}`}>
          {n.failedStep ? <span className="text-rose-200">Failed at: {n.failedStep}</span>
            : waiting ? <span className="text-amber-200/90">{waiting}</span>
            : slower ? <span className="text-amber-200">+{formatDuration(slower.deltaMs)} vs usual {formatDuration(slower.baselineMs)}</span>
            : now ? <span className="text-sky-200/90">Now: {now}</span>
            : group ? n.title
            : n.environment ? `Environment · ${n.environment}` : LABEL[n.status]}
        </span>
      </button>
      {group && (
        <button type="button" aria-expanded={expanded} onClick={onToggle} className="absolute right-2 top-[30px] rounded px-1 text-[12px] text-zinc-400 hover:text-zinc-100">{expanded ? "Hide jobs" : "Show all jobs"}</button>
      )}
      {n.evidence.length > 0 && <div className="px-3 pl-9" style={{ height: EVIDENCE_H }}><EvidenceChips items={n.evidence} compact /></div>}
      {expanded && (
        <ul className="border-t border-white/5 px-3 py-1">
          {n.jobs.map((j) => (
            <li key={j.id} style={{ height: JOB_ROW_H }}>
              <button type="button" onClick={() => onSelectJob(n.id, j.id)} title={j.waitReason ?? (j.currentStep ? `Now: ${j.currentStep}` : j.name)} className="flex h-full w-full items-center gap-2 rounded text-left text-[12px] text-zinc-300 hover:text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-sky-400">
                <StatusIcon status={j.status} /><span className="min-w-0 flex-1 truncate">{shortJobName(n, j)}</span><span className="font-mono text-[12px] text-zinc-500">{formatDuration(j.durationMs)}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** A job's name without the reusable-workflow caller prefix GitHub adds ("Caller / Inner"). */
function shortJobName(node: RunNode, job: RunJob): string {
  if (!node.group) return job.name;
  const at = job.name.indexOf(" / ");
  return at >= 0 ? job.name.slice(at + 3) : job.name;
}

/** Every job of the run, like a table of contents, grouped by reusable workflow; picks the job on the map. */
function JobList({ graph, selected, focusJob, onSelect, onSelectJob }: { graph: RunGraph; selected: string | null; focusJob: number | null; onSelect: (id: string | null) => void; onSelectJob: (nodeId: string, jobId: number) => void }) {
  let lastGroup: string | null = null;
  const rows: React.ReactNode[] = [];
  for (const n of graph.nodes) {
    if (n.group && n.group.id !== lastGroup) rows.push(<li key={`g${n.group.id}`} className="px-2 pb-0.5 pt-2 text-[12px] font-medium text-zinc-400" title={`Reusable workflow ${n.group.workflow}`}>{n.group.title}</li>);
    lastGroup = n.group?.id ?? null;
    const indent = n.group ? "pl-5" : "pl-2";
    if (!n.jobs.length) {
      rows.push(
        <li key={`n${n.id}`}>
          <button type="button" onClick={() => onSelect(selected === n.id ? null : n.id)} aria-current={selected === n.id ? "true" : undefined}
            className={`flex w-full items-start gap-2 rounded-md py-1.5 pr-2 text-left text-[12px] hover:bg-white/[0.04] ${indent} ${selected === n.id ? "bg-white/[0.06] text-white" : "text-zinc-300"}`}>
            <StatusIcon status={n.status} /><span className="min-w-0 flex-1"><span className="block truncate">{n.title}</span>{n.waitReason && <span className="block truncate text-[12px] text-zinc-500">{n.waitReason}</span>}</span>
          </button>
        </li>,
      );
      continue;
    }
    for (const j of n.jobs) {
      const current = selected === n.id && (focusJob === j.id || (focusJob === null && n.jobs.length === 1));
      const sub = j.status === "queued" || j.status === "waiting" ? j.waitReason : j.status === "running" && j.currentStep ? `Now: ${j.currentStep}` : j.failedStep ? `Failed at: ${j.failedStep}` : null;
      rows.push(
        <li key={`j${j.id}`}>
          <button type="button" onClick={() => (current ? onSelect(null) : onSelectJob(n.id, j.id))} aria-current={current ? "true" : undefined}
            className={`flex w-full items-start gap-2 rounded-md py-1.5 pr-2 text-left text-[12px] hover:bg-white/[0.04] ${indent} ${current ? "bg-white/[0.06] text-white" : "text-zinc-300"}`}>
            <StatusIcon status={j.status} />
            <span className="min-w-0 flex-1"><span className="block truncate">{shortJobName(n, j)}</span>{sub && <span className={`block truncate text-[12px] ${j.failedStep ? "text-rose-200/80" : "text-zinc-500"}`}>{sub}</span>}</span>
          </button>
        </li>,
      );
    }
  }
  return (
    <nav aria-label="All jobs" className="min-w-0 rounded-xl border border-white/10 bg-[#0e0e0e] p-2 lg:max-h-[680px] lg:overflow-auto">
      <p className="px-2 pb-1 pt-1 text-[12px] text-zinc-500">All jobs</p>
      <ul>{rows}</ul>
    </nav>
  );
}

function NodeDetail({ node, graph, focusJob, canDecide, repository, onClose, onRunChanged }: { node: RunNode; graph: RunGraph; focusJob: number | null; canDecide: boolean; repository: string; onClose: () => void; onRunChanged: () => void }) {
  const ref = useRef<HTMLElement>(null);
  useEffect(() => { ref.current?.focus(); }, [node.id, focusJob]);
  const [open, setOpen] = useState<Set<number>>(() => new Set());
  const isOpen = (j: RunJob) => open.has(j.id) || j.id === focusJob || node.jobs.length === 1;
  const toggle = (id: number) => setOpen((cur) => { const next = new Set(cur); if (next.has(id)) next.delete(id); else next.add(id); return next; });
  return (
    <section ref={ref} tabIndex={-1} aria-label={`${node.title} jobs`} className="rounded-xl border border-white/10 bg-[#0e0e0e] p-4 outline-none">
      <div className="flex items-center gap-2">
        <StatusIcon status={node.status} />
        <h2 className="min-w-0 truncate text-sm font-medium text-zinc-100">{node.group ? <span className="text-zinc-500">{node.group.title} / </span> : null}{node.title}</h2>
        <StatusDot tone={TONE[node.status]} label={LABEL[node.status]} />
        <button type="button" onClick={onClose} className="ml-auto rounded-sm px-2 text-xs text-zinc-400 hover:text-white">Close</button>
      </div>
      <p className="mt-1 text-[12px] text-zinc-500">
        {node.durationMs !== null ? `Took ${formatDuration(node.durationMs)}` : "Not started"}
        {node.baselineMs !== null ? ` · usually ${formatDuration(node.baselineMs)}` : ""}
        {node.queuedMs ? ` · waited ${formatDuration(node.queuedMs)} for a machine` : ""}
        {node.environment ? ` · environment ${node.environment}` : ""}
        {node.group ? ` · reusable workflow ${node.group.workflow}` : ""}
      </p>
      <ul className="mt-3 space-y-2">
        {node.jobs.length === 0 && <li className="text-xs text-zinc-500">{node.waitReason ?? "GitHub has not started this stage yet."}</li>}
        {node.jobs.map((j) => <JobPanel key={j.id} node={node} job={j} open={isOpen(j)} onToggle={() => toggle(j.id)} runId={graph.run.id} repository={repository} canRerun={canDecide && graph.run.canRerunJobs} onRunChanged={onRunChanged} />)}
      </ul>
      {node.gates.filter((g) => g.state !== "pending").map((g) => <p key={`${g.kind}:${g.requestId ?? g.environment}`} className="mt-2 text-[12px] text-zinc-400">{g.kind === "v19_approval" ? "V19 approval" : "GitHub environment"} for {g.environment}: {g.state}{g.decidedAt ? ` ${ago(g.decidedAt)}` : ""}{g.note ? ` · “${g.note}”` : ""}</p>)}
    </section>
  );
}

function GateCard({ gate, stage, runId, repository, canDecide, onDecided }: { gate: RunGate; stage: string | null; runId: number; repository: string; canDecide: boolean; onDecided: () => void }) {
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState<"approve" | "reject" | null>(null);
  const [message, setMessage] = useState<{ text: string; link?: string } | null>(null);
  const [openedAt] = useState(() => Date.now());
  const decide = async (decision: "approve" | "reject") => {
    if (decision === "reject" && !note.trim()) { setMessage({ text: ERRORS.note_required }); return; }
    setBusy(decision); setMessage(null);
    try {
      const res = await fetch(`/api/control/pipeline-runs/${runId}/decision`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ repository, decision, note, gate: gate.kind === "v19_approval" ? { kind: gate.kind, requestId: gate.requestId } : { kind: gate.kind, environment: gate.environment } }) });
      const body = await res.json().catch(() => ({}));
      if (!body.ok) { setMessage({ text: (typeof body.message === "string" && body.message) || (ERRORS[body.error] ?? "The decision was not recorded."), link: body.settingsUrl }); return; }
      setMessage({ text: body.data.state === "first_approval_recorded" ? "First approval recorded. A second owner or admin must approve." : decision === "approve" ? "Approved. The run continues." : "Rejected. The run stops at this stage." });
      onDecided();
    } catch { setMessage({ text: "The decision was not recorded. Try again." }); }
    finally { setBusy(null); }
  };
  return (
    <div role="region" aria-label={`Approval for ${gate.environment}`} className="rounded-xl border border-white/10 bg-white/4 p-4">
      <div className="flex flex-wrap items-start gap-3">
        <div className="min-w-0 flex-1">
          <p className="text-sm font-medium text-amber-100">{stage ? `${stage} is waiting` : "This run is waiting"} for approval to {gate.environment}</p>
          <p className="mt-1 text-[12px] leading-5 text-zinc-400">
            {gate.kind === "v19_approval" ? (gate.awaitingSecondApprover ? "One approval recorded. This lane needs a second, different owner or admin." : gate.summary ?? "The pipeline asked V19 for permission.")
              : `GitHub is holding this job for the ${gate.environment} environment${gate.reviewers?.length ? `. GitHub reviewers: ${gate.reviewers.join(", ")}` : ""}.`}
            {gate.waitingSince ? ` Waiting ${formatDuration(openedAt - Date.parse(gate.waitingSince))}.` : ""}
          </p>
        </div>
        {canDecide ? (
          <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
            <input aria-label="Note (required to reject)" value={note} onChange={(e) => setNote(e.target.value)} maxLength={900} placeholder="Note (required to reject)" className="min-h-9 min-w-0 flex-1 rounded-md border border-white/10 bg-[#111] px-2 text-sm text-zinc-100 placeholder:text-zinc-600 sm:w-64" />
            <button type="button" disabled={busy !== null} onClick={() => void decide("reject")} className="cockpit-btn disabled:opacity-50">{busy === "reject" ? "Rejecting…" : "Reject"}</button>
            <button type="button" disabled={busy !== null} onClick={() => void decide("approve")} className="cockpit-btn cockpit-btn-primary disabled:opacity-50">{busy === "approve" ? "Approving…" : "Approve"}</button>
          </div>
        ) : <p className="text-[12px] text-zinc-500">An owner or admin decides this stage.</p>}
      </div>
      {message && <p role="status" className="mt-2 text-[12px] text-zinc-300">{message.text}{message.link ? <> <a className="underline" href={message.link} target="_blank" rel="noreferrer">Open environment settings</a></> : null}</p>}
    </div>
  );
}

const ANNOTATION_TONE: Record<RunAnnotation["level"], string> = { failure: "text-rose-200", warning: "text-amber-200", notice: "text-zinc-300" };
const ANNOTATION_WORD: Record<RunAnnotation["level"], string> = { failure: "Error", warning: "Warning", notice: "Notice" };

/** One job: where it runs or why it waits, what GitHub flagged, and every step with its own log. */
function JobPanel({ node, job, open, onToggle, runId, repository, canRerun, onRunChanged }: { node: RunNode; job: RunJob; open: boolean; onToggle: () => void; runId: number; repository: string; canRerun: boolean; onRunChanged: () => void }) {
  const [openSteps, setOpenSteps] = useState<Set<number>>(() => new Set());
  const failedStep = job.steps.find((s) => s.status === "failed")?.number ?? null;
  const stepOpen = (s: RunStep) => openSteps.has(s.number) || (s.number === failedStep && !openSteps.has(-s.number));
  const toggleStep = (s: RunStep) => setOpenSteps((cur) => {
    const next = new Set(cur);
    if (stepOpen(s)) { next.delete(s.number); if (s.number === failedStep) next.add(-s.number); } else { next.add(s.number); next.delete(-s.number); }
    return next;
  });
  const meta = [
    job.labels.length ? `Runs on ${job.labels.join(", ")}` : null,
    job.runner ? `machine ${job.runner}` : null,
    job.queuedMs !== null && job.queuedMs >= 1000 && job.status !== "queued" ? `waited ${formatDuration(job.queuedMs)} for it` : null,
  ].filter(Boolean).join(" · ");
  return (
    <li className="rounded-lg border border-white/8 bg-black/20">
      <div className="flex items-center gap-2 px-3 py-2 text-[13px]">
        <button type="button" aria-expanded={open} onClick={onToggle} className="flex min-w-0 flex-1 items-center gap-2 text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-sky-400">
          <span aria-hidden className={`text-[12px] text-zinc-500 transition ${open ? "rotate-90" : ""}`}>▶</span>
          <StatusIcon status={job.status} />
          <span className="min-w-0 flex-1 truncate text-zinc-100">{shortJobName(node, job)}</span>
          <span className="font-mono text-[12px] text-zinc-500">{formatDuration(job.durationMs)}</span>
        </button>
        {canRerun && <RerunJobButton job={job} runId={runId} repository={repository} onDone={onRunChanged} />}
        {job.url && <a className="text-[12px] text-zinc-400 underline decoration-white/20 hover:text-white" href={job.url} target="_blank" rel="noreferrer">GitHub</a>}
      </div>
      {open && (
        <div className="border-t border-white/5 px-3 pb-3 pt-2">
          {job.waitReason && (job.status === "queued" || job.status === "waiting" || job.status === "pending") && (
            <p role="status" className="mb-2 rounded-md border border-white/10 bg-white/4 px-3 py-2 text-[12px] text-amber-100/90">{job.waitReason}{job.queuedMs ? ` · ${formatDuration(job.queuedMs)} so far` : ""}</p>
          )}
          {meta && <p className="text-[12px] text-zinc-500">{meta}</p>}
          {job.annotations.length > 0 && (
            <ul aria-label="Errors and warnings" className="mt-2 space-y-1">
              {job.annotations.map((a, i) => (
                <li key={i} className="rounded-md border border-white/8 bg-white/[0.02] px-3 py-1.5 text-[12px] leading-5">
                  <span className={`font-medium ${ANNOTATION_TONE[a.level]}`}>{ANNOTATION_WORD[a.level]}</span>
                  {a.path && <span className="ml-2 font-mono text-[12px] text-zinc-400">{a.path}{a.line ? `:${a.line}` : ""}</span>}
                  <span className="block whitespace-pre-wrap text-zinc-300">{a.title ? `${a.title}: ` : ""}{a.message}</span>
                </li>
              ))}
            </ul>
          )}
          {job.steps.length > 0 ? (
            <ol aria-label={`Steps of ${job.name}`} className="mt-2">
              {job.steps.map((st) => (
                <li key={st.number}>
                  <button type="button" aria-expanded={stepOpen(st)} disabled={st.status === "pending" || st.status === "queued"} onClick={() => toggleStep(st)}
                    className="flex w-full items-center gap-2 rounded px-1 py-1 text-left text-[12px] text-zinc-300 hover:bg-white/[0.03] disabled:cursor-default disabled:hover:bg-transparent focus-visible:outline focus-visible:outline-2 focus-visible:outline-sky-400">
                    <span aria-hidden className={`w-3 text-[12px] text-zinc-600 transition ${stepOpen(st) ? "rotate-90" : ""}`}>{st.status === "pending" || st.status === "queued" ? "" : "▶"}</span>
                    <StatusIcon status={st.status} />
                    <span className={`min-w-0 flex-1 truncate ${st.status === "skipped" ? "text-zinc-500" : ""}`}>{st.name}</span>
                    <span className="font-mono text-[12px] text-zinc-500">{st.status === "skipped" ? "skipped" : formatDuration(st.durationMs)}</span>
                  </button>
                  {stepOpen(st) && <StepLog job={job} step={st} runId={runId} repository={repository} />}
                </li>
              ))}
            </ol>
          ) : (
            <p className="mt-2 text-[12px] text-zinc-500">{job.status === "queued" || job.status === "pending" || job.status === "waiting" ? "Steps appear once a machine picks the job up." : "GitHub reported no steps for this job."}</p>
          )}
        </div>
      )}
    </li>
  );
}

/** One step's own log, read again every few seconds while the step is still running. */
function StepLog({ job, step, runId, repository }: { job: RunJob; step: RunStep; runId: number; repository: string }) {
  const [log, setLog] = useState<Load<JobLog>>({ kind: "loading" });
  const running = step.status === "running";
  useEffect(() => {
    let alive = true;
    const load = () => void fetchJson<JobLog>(`/api/control/pipeline-runs/${runId}/jobs/${job.id}/log?repository=${encodeURIComponent(repository)}&step=${step.number}`)
      .then((r) => { if (alive) setLog((prev) => r.ok ? { kind: "ready", data: r.data } : prev.kind === "ready" ? prev : { kind: "error", error: r.error }); });
    load();
    if (!running) return () => { alive = false; };
    const timer = setInterval(() => { if (document.visibilityState === "visible") load(); }, POLL_MS);
    return () => { alive = false; clearInterval(timer); };
  }, [runId, job.id, repository, step.number, running, step.completedAt]);
  if (log.kind === "loading") return <p role="status" className="cockpit-loading ml-7 py-1">Reading this step&apos;s log from GitHub…</p>;
  if (log.kind === "error") {
    const text = log.error === "log_unavailable" && running ? "GitHub has not published this step's output yet. V19 checks again every 5 seconds." : ERRORS[log.error] ?? "The log could not be read.";
    return <p role="alert" className="ml-7 py-1 text-[12px] text-zinc-400">{text}</p>;
  }
  return <LogView log={log.data} live={running} jobUrl={job.url} />;
}

function RerunJobButton({ job, runId, repository, onDone }: { job: RunJob; runId: number; repository: string; onDone: () => void }) {
  const [armed, setArmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const go = async () => {
    if (!armed) { setArmed(true); setMessage(null); return; }
    setArmed(false); setBusy(true);
    try {
      const res = await fetch(`/api/control/pipeline-runs/${runId}/actions`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ repository, action: "rerun_job", jobId: job.id }) });
      const body = await res.json().catch(() => ({}));
      setMessage(body.ok ? "Running again." : ERRORS[body.error] ?? "GitHub did not accept the request.");
      if (body.ok) onDone();
    } catch { setMessage("GitHub did not accept the request. Try again."); }
    finally { setBusy(false); }
  };
  return (
    <span className="flex items-center gap-2">
      {message && <span role="status" className="text-[12px] text-zinc-400">{message}</span>}
      <button type="button" disabled={busy} onClick={() => void go()} onBlur={() => setArmed(false)} aria-label={`Re-run job ${job.name}`}
        className={`rounded border px-2 py-0.5 text-[12px] disabled:opacity-50 ${armed ? "border-white/50 text-white" : "border-white/10 text-zinc-300 hover:bg-white/5"}`}>
        {busy ? "Starting…" : armed ? "Confirm re-run" : "Re-run job"}
      </button>
    </span>
  );
}

/** A step's log with find, copy and a link to GitHub's full log. */
function LogView({ log, live = false, jobUrl = null }: { log: JobLog; live?: boolean; jobUrl?: string | null }) {
  const [query, setQuery] = useState("");
  const [copied, setCopied] = useState(false);
  const needle = query.trim().toLowerCase();
  const shown = needle ? log.lines.filter((l) => l.toLowerCase().includes(needle)) : log.lines;
  const copy = () => void Promise.resolve().then(() => navigator.clipboard.writeText(log.lines.join("\n"))).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500); }, () => undefined);
  const name = log.step?.name ?? log.jobName;
  return (
    <div className="mb-2 ml-7 mt-1 space-y-2">
      {log.errors.length > 0 && (
        <ul aria-label="Errors" className="space-y-1 rounded-md border border-rose-400/20 bg-rose-400/[0.04] px-3 py-2">
          {log.errors.map((e, i) => <li key={i} className="font-mono text-[12px] leading-5 text-rose-100">{e}</li>)}
        </ul>
      )}
      {log.warnings.length > 0 && (
        <ul aria-label="Warnings" className="space-y-1 rounded-md border border-white/10 bg-white/4 px-3 py-2">
          {log.warnings.map((e, i) => <li key={i} className="font-mono text-[12px] leading-5 text-amber-100/90">{e}</li>)}
        </ul>
      )}
      {log.lines.length > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          <input type="search" aria-label={`Find in the log of ${name}`} placeholder="Find in this step's log" value={query} onChange={(e) => setQuery(e.target.value)}
            className="h-7 min-w-40 max-w-xs flex-1 rounded-md border border-white/10 bg-black/40 px-2 text-[12px] text-zinc-200 placeholder:text-zinc-500 focus:border-white/30 focus:outline-none" />
          {needle && <span role="status" className="text-[12px] text-zinc-400">{shown.length} matching line{shown.length === 1 ? "" : "s"}</span>}
          <button type="button" onClick={copy} className="cockpit-btn cockpit-btn-sm">{copied ? "Copied" : "Copy"}</button>
          {jobUrl && <a className="text-[12px] text-zinc-400 underline decoration-white/20 hover:text-white" href={jobUrl} target="_blank" rel="noreferrer">Full log on GitHub</a>}
        </div>
      )}
      <pre aria-label={log.step ? `Log of step ${log.step.name}` : `Last lines of ${log.jobName}`} className="max-h-80 overflow-auto rounded-md border border-white/10 bg-black/60 p-3 font-mono text-[12px] leading-5 text-zinc-300">{log.truncated && !needle ? "…\n" : ""}{shown.join("\n") || (needle ? "No line matches." : live ? "No output yet." : "This step wrote no output.")}</pre>
      {log.truncated && <p className="text-[12px] text-zinc-500">Showing the last {log.lines.length} lines of this step.</p>}
      {live && <p className="text-[12px] text-sky-300">Live · refreshes every 5s</p>}
    </div>
  );
}

function RunActions({ actions, runId, repository, onDone }: { actions: RunAction[]; runId: number; repository: string; onDone: () => void }) {
  const [armed, setArmed] = useState<RunAction | null>(null);
  const [busy, setBusy] = useState<RunAction | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [debug, setDebug] = useState(false);
  const canRerun = actions.some((a) => a !== "cancel");
  const run = async (action: RunAction) => {
    // Two clicks: the first arms the button, the second sends. No browser dialogs.
    if (armed !== action) { setArmed(action); setMessage(null); return; }
    setArmed(null); setBusy(action);
    try {
      const res = await fetch(`/api/control/pipeline-runs/${runId}/actions`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ repository, action, ...(debug && action !== "cancel" ? { debug: true } : {}) }) });
      const body = await res.json().catch(() => ({}));
      setMessage(body.ok ? `${ACTION_LABEL[action].done}${debug && action !== "cancel" ? " Debug logs are on for this attempt." : ""}` : ERRORS[body.error] ?? "GitHub did not accept the request.");
      if (body.ok || body.error === "run_already_finished" || body.error === "run_still_running") onDone();
    } catch { setMessage("GitHub did not accept the request. Try again."); }
    finally { setBusy(null); }
  };
  return (
    <div className="flex flex-wrap items-center gap-2">
      {actions.map((a) => (
        <button key={a} type="button" disabled={busy !== null} onClick={() => void run(a)} onBlur={() => setArmed((cur) => cur === a ? null : cur)}
          className={`min-h-8 rounded-md border px-3 text-[12px] disabled:opacity-50 ${armed === a ? (a === "cancel" ? "border-rose-300/60 text-rose-100" : "border-white/50 text-white") : "border-white/10 text-zinc-200 hover:bg-white/5"}`}>
          {busy === a ? ACTION_LABEL[a].busy : armed === a ? ACTION_LABEL[a].confirm : ACTION_LABEL[a].idle}
        </button>
      ))}
      {canRerun && (
        <label className="flex cursor-pointer items-center gap-1.5 text-[12px] text-zinc-400">
          <input type="checkbox" checked={debug} disabled={busy !== null} onChange={(e) => setDebug(e.target.checked)} className="accent-white" />
          With debug logs
        </label>
      )}
      {message && <p role="status" className="text-[12px] text-zinc-400">{message}</p>}
    </div>
  );
}

const TL_LABEL_W = 200;
const TL_BAR_COLOR: Record<RunNodeStatus, string> = { pending: "bg-zinc-600", queued: "bg-amber-300/70", running: "bg-sky-400", waiting: "bg-amber-300/70", success: "bg-emerald-400/80", failed: "bg-rose-400", cancelled: "bg-zinc-500", skipped: "bg-zinc-700" };

/** Gantt view: when each stage ran, how they overlapped, and where "usual" would have ended. */
function Timeline({ graph, selected, onSelect }: { graph: RunGraph; selected: string | null; onSelect: (id: string | null) => void }) {
  const rows = graph.nodes.filter((n) => n.startOffsetMs !== null).sort((a, b) => a.startOffsetMs! - b.startOffsetMs! || a.column - b.column);
  const notRun = graph.nodes.filter((n) => n.startOffsetMs === null);
  const total = Math.max(1, graph.run.durationMs ?? 0, ...rows.map((n) => Math.max(n.endOffsetMs ?? 0, (n.startOffsetMs ?? 0) + (n.baselineMs ?? 0))));
  const pct = (v: number) => `${Math.min(100, (v / total) * 100)}%`;
  const ticks = [0, 0.25, 0.5, 0.75, 1];
  return (
    <div className="min-w-[640px] px-4 py-3">
      <div className="relative mb-2 h-4 text-[12px] text-zinc-500" style={{ marginLeft: TL_LABEL_W }}>
        {ticks.map((t) => <span key={t} className="absolute -translate-x-1/2 font-mono" style={{ left: `${t * 100}%` }}>{formatDuration(total * t)}</span>)}
      </div>
      <ul className="space-y-1.5">
        {rows.map((n) => {
          const start = n.startOffsetMs!;
          const end = n.endOffsetMs ?? start;
          const usualEnd = n.baselineMs !== null ? start + n.baselineMs : null;
          return (
            <li key={n.id}>
              <button type="button" onClick={() => onSelect(selected === n.id ? null : n.id)} aria-pressed={selected === n.id}
                aria-label={`${n.title}: started ${formatDuration(start)} in, took ${formatDuration(n.durationMs)}${n.baselineMs !== null ? `, usually ${formatDuration(n.baselineMs)}` : ""}`}
                className={`flex w-full items-center rounded-md py-1 text-left hover:bg-white/[0.03] focus-visible:outline focus-visible:outline-2 focus-visible:outline-sky-400 ${selected === n.id ? "bg-white/[0.05]" : ""}`}>
                <span className="flex shrink-0 items-center gap-2 pr-3 text-[12px] text-zinc-200" style={{ width: TL_LABEL_W }}><StatusIcon status={n.status} /><span className="truncate">{n.title}</span></span>
                <span className="relative h-5 flex-1">
                  <span aria-hidden className="absolute inset-y-[9px] left-0 right-0 bg-white/[0.04]" />
                  <span aria-hidden className={`absolute inset-y-1 rounded-sm ${TL_BAR_COLOR[n.status]} ${n.status === "running" ? "animate-pulse motion-reduce:animate-none" : ""}`} style={{ left: pct(start), width: `max(2px, calc(${pct(end)} - ${pct(start)}))` }} />
                  {usualEnd !== null && <span aria-hidden title={`Usually ends here (${formatDuration(n.baselineMs)})`} className="absolute inset-y-0 w-px bg-white/50" style={{ left: pct(usualEnd) }} />}
                  <span className="absolute top-0.5 font-mono text-[12px] text-zinc-400" style={{ left: `calc(${pct(end)} + 6px)` }}>{formatDuration(n.durationMs)}</span>
                </span>
              </button>
            </li>
          );
        })}
      </ul>
      {notRun.length > 0 && <p className="mt-3 text-[12px] text-zinc-500">Not run: {notRun.map((n) => n.title).join(", ")}</p>}
      <p className="mt-2 text-[12px] text-zinc-600">The thin white mark shows where a stage usually ends, from recent successful runs.</p>
    </div>
  );
}
