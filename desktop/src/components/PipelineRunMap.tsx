import { humanError } from "../lib/errorMessages";
import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { ExternalLink } from "./Primitives";
import { desktopClient, type DeploymentExecution, type PipelineAnnotation, type PipelineGate, type PipelineJob, type PipelineJobLog, type PipelineNode, type PipelineEvidence, type PipelineEvidenceKind, type PipelineNodeStatus, type PipelineRunAction, type PipelineRunGraph, type PipelineRunList, type PipelineStep } from "../lib/desktopClient";
import "./PipelineRunMap.css";
import { PipelineFlight } from "./PipelineFlight";
import { layersAvailable } from "../../../lib/pipelineRuns/layersScene";
import { Notice } from "./Notice";
import { rememberRepository, rememberedRepository, repositoryChoiceNote } from "../lib/runsRepository";

type RunViewMode = "flight" | "layers" | "map" | "timeline";
const RUN_VIEW_MODES: RunViewMode[] = ["flight", "layers", "map", "timeline"];
const RUN_VIEW_LABEL: Record<RunViewMode, string> = { flight: "Flight path", layers: "Layers", map: "Stage map", timeline: "Timeline" };
const RUN_VIEW_HINT: Record<RunViewMode, string> = { flight: "The run as one track at true time scale", layers: "The run as one floor per environment", map: "Every stage as a card, with its jobs", timeline: "When each stage ran" };

/**
 * Live pipeline run map. The build runs on GitHub Actions; the desktop app shows every
 * stage, job, step, duration and artifact of the run and lets owners and admins decide gated
 * stages, read each step's log (refreshed while it runs), see why a job is still waiting,
 * and re-run a job or the run, or cancel it, without opening GitHub.
 * The server lays out the map and compares durations with recent green runs; this only renders it.
 */

const COL_W = 288;
const NODE_W = 240;
const NODE_H = 52;
const TAB_H = 20;
const GAP_Y = 22;
const PAD = 22;
const JOB_ROW_H = 26;
const EVIDENCE_H = 22;
const POLL_MS = 5000;

const LABEL: Record<PipelineNodeStatus, string> = { pending: "Not started", queued: "Queued", running: "Running", waiting: "Waiting for approval", success: "Succeeded", failed: "Failed", cancelled: "Cancelled", skipped: "Skipped" };
const LIVE = new Set<PipelineNodeStatus>(["pending", "queued", "running", "waiting"]);
const ERRORS: Record<string, string> = {
  github_not_connected: "Connect the V19 GitHub App to this workspace to see runs.",
  github_token_unavailable: "GitHub did not issue a token for this repository. Check the V19 App still has access to it.",
  github_unavailable: "GitHub did not answer. Try Refresh.",
  repository_not_in_workspace: "That repository is not connected to this workspace.",
  run_not_found: "GitHub has no such run for this repository.",
  desktop_session_required: "Only workspace owners and admins can approve, reject, re-run or cancel.",
  note_required: "Say why you are rejecting, so whoever started the run knows what to fix.",
  self_approval_forbidden: "You created the key this pipeline uses, so another owner or admin must decide.",
  self_approval_team_recently_changed: "The team changed in the last 24 hours, so another owner or admin must decide.",
  second_approver_must_differ: "This stage needs two different approvers. Someone else must give the second approval.",
  not_pending: "This gate was already decided. The map has been refreshed.",
  expired: "This approval request expired. The run will need to ask again.",
  v19_not_protection_rule: "GitHub only accepts V19's answer once the V19 App is a deployment protection rule on this environment.",
  environment_busy: "Another deploy holds this environment. Approve this run when it's its turn (Runs → Who's deploying).",
  deploy_slot_required: "This environment takes deploys only in a booked slot, and no open slot covers this run. Book one that names this repository, or your own, in Deployments → Calendar, then approve.",
  deploy_slots_unavailable: "V19 couldn't read the deploy calendar to check for a booked slot, so the run wasn't approved. Try again in a moment.",
  run_still_running: "The run is still going. Cancel it first, or wait for it to finish.",
  run_already_finished: "The run already finished. The map has been refreshed.",
  v19_cannot_control_runs: "GitHub refused. The V19 GitHub App needs Actions read and write access on this repository.",
  job_not_in_run: "That job does not belong to this run.",
  log_unavailable: "GitHub no longer keeps this log (logs expire after the repository's retention period).",
  step_not_in_job: "That step does not belong to this job.",
  step_not_started: "This step has not started yet.",
};

const ACTION_LABEL: Record<PipelineRunAction, { idle: string; confirm: string; busy: string; done: string }> = {
  rerun_failed: { idle: "Re-run failed jobs", confirm: "Confirm re-run of failed jobs", busy: "Starting…", done: "Failed jobs are running again." },
  rerun: { idle: "Re-run all jobs", confirm: "Confirm re-run of all jobs", busy: "Starting…", done: "Every job is running again." },
  cancel: { idle: "Cancel run", confirm: "Confirm cancel", busy: "Cancelling…", done: "Cancel requested. GitHub stops the run in a few seconds." },
};

const EVIDENCE_LABEL: Record<PipelineEvidenceKind, string> = { tests: "Tests", scan: "Scan", sbom: "SBOM", signature: "Signed", provenance: "Provenance" };
const EVIDENCE_WORD: Record<PipelineEvidence["state"], string> = { passed: "passed", failed: "failed", running: "running", pending: "not run yet" };
const GATE_WORD: Record<PipelineGate["state"], string> = { pending: "waiting", approved: "approved", rejected: "rejected", expired: "expired", other: "" };

function EvidenceChips({ items }: { items: PipelineEvidence[] }) {
  return (
    <span className="run-map-evidence">
      {items.map(e => <span key={e.kind} data-state={e.state} title={`${EVIDENCE_LABEL[e.kind]} ${EVIDENCE_WORD[e.state]} (${e.source})`}>{e.state === "passed" ? "✓" : e.state === "failed" ? "✕" : "•"} {EVIDENCE_LABEL[e.kind]}</span>)}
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

export function formatRunDuration(ms: number | null | undefined): string {
  if (ms === null || ms === undefined) return "–";
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ${s % 60}s`;
  return `${Math.floor(m / 60)}h ${m % 60}m`;
}

function Icon({ status }: { status: PipelineNodeStatus }) {
  return <span className="run-map-icon" data-status={status} aria-hidden="true" />;
}

// A client that cannot read runs shows the error state instead of failing the whole Deployments view.
function fetchRunList(repo: string | null) {
  return Promise.resolve().then(() => desktopClient.pipelineRuns(repo, repo ? null : rememberedRepository())).catch(() => ({ ok: false as const, error: "github_unavailable" }));
}
function fetchRunGraph(repo: string, id: number) {
  return Promise.resolve().then(() => desktopClient.pipelineRun(repo, id)).catch(() => ({ ok: false as const, error: "github_unavailable" }));
}
function fetchStepLog(repo: string, runId: number, jobId: number, step: number) {
  return Promise.resolve().then(() => desktopClient.pipelineJobLog(repo, runId, jobId, step)).catch(() => ({ ok: false as const, error: "github_unavailable" }));
}
function sendRerunJob(repo: string, runId: number, jobId: number) {
  return Promise.resolve().then(() => desktopClient.rerunPipelineJob(runId, { repository: repo, jobId })).catch(() => ({ ok: false as const, error: "github_unavailable" }));
}

/** A job's name without the reusable-workflow caller prefix GitHub adds ("Caller / Inner"). */
function shortJobName(node: PipelineNode, job: PipelineJob): string {
  if (!node.group) return job.name;
  const at = job.name.indexOf(" / ");
  return at >= 0 ? job.name.slice(at + 3) : job.name;
}
function jobWaiting(job: PipelineJob): string | null {
  return (job.status === "queued" || job.status === "waiting" || job.status === "pending") ? job.waitReason ?? null : null;
}
function sendRunAction(repo: string, runId: number, action: PipelineRunAction, debug = false) {
  return Promise.resolve().then(() => desktopClient.controlPipelineRun(runId, debug && action !== "cancel" ? { repository: repo, action, debug: true } : { repository: repo, action })).catch(() => ({ ok: false as const, error: "github_unavailable" }));
}

type Load<T> = { kind: "loading" } | { kind: "error"; error: string } | { kind: "ready"; data: T };

/** A run another view asked to open here (Run history, the Environment board). `nonce` makes a repeat request count. */
export interface PipelineRunFocus { repository: string; runId: number; nonce: number }

export function PipelineRunMap({ onConnectGithub, focus, records, onOpenRecord }: { onConnectGithub?: () => void; focus?: PipelineRunFocus | null; records?: readonly Pick<DeploymentExecution, "id" | "repositoryFullName" | "workflowRunId">[]; onOpenRecord?: (executionId: string) => void }) {
  const [list, setList] = useState<Load<PipelineRunList>>({ kind: "loading" });
  const [repository, setRepository] = useState<string | null>(null);
  const [runId, setRunId] = useState<number | null>(null);
  const [graph, setGraph] = useState<{ key: string; load: Load<PipelineRunGraph> } | null>(null);
  const [selected, setSelected] = useState<{ key: string; id: string } | null>(null);
  // A run opened from another view stays selected even when it is older than the 20 runs listed.
  const pinned = useRef<{ repository: string; runId: number } | null>(null);

  const applyList = useCallback((result: Awaited<ReturnType<typeof fetchRunList>>) => {
    if (!result.ok) { setList({ kind: "error", error: result.error }); return; }
    setList({ kind: "ready", data: result.data });
    setRepository(result.data.repository);
    const pin = pinned.current && result.data.repository && pinned.current.repository.toLowerCase() === result.data.repository.toLowerCase() ? pinned.current.runId : null;
    setRunId(current => pin ?? (current && result.data.runs.some(r => r.id === current) ? current : (result.data.runs.find(r => LIVE.has(r.status)) ?? result.data.runs[0])?.id ?? null));
  }, []);
  const applyGraph = useCallback((key: string, result: Awaited<ReturnType<typeof fetchRunGraph>>) => {
    // A failed background refresh keeps the last good map instead of blanking it.
    setGraph(prev => result.ok ? { key, load: { kind: "ready", data: result.data } } : prev && prev.key === key && prev.load.kind === "ready" ? prev : { key, load: { kind: "error", error: result.error } });
  }, []);
  const reloadList = useCallback((repo: string | null) => { void fetchRunList(repo).then(applyList); }, [applyList]);
  const reloadGraph = useCallback((repo: string, id: number) => { void fetchRunGraph(repo, id).then(r => applyGraph(`${repo}#${id}`, r)); }, [applyGraph]);
  const pickRepository = (repo: string) => { rememberRepository(repo); pinned.current = null; setRunId(null); reloadList(repo); };

  const focusNonce = focus?.nonce ?? null;
  useEffect(() => {
    let alive = true;
    if (focus) { pinned.current = { repository: focus.repository, runId: focus.runId }; setRunId(focus.runId); }
    void fetchRunList(focus?.repository ?? null).then(r => { if (alive) applyList(r); });
    return () => { alive = false; };
    // Only a new focus request reloads; the focus object itself is recreated on every parent render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [applyList, focusNonce]);
  const currentKey = repository && runId ? `${repository}#${runId}` : null;
  useEffect(() => {
    if (!repository || !runId) return;
    let alive = true;
    void fetchRunGraph(repository, runId).then(r => { if (alive) applyGraph(`${repository}#${runId}`, r); });
    return () => { alive = false; };
  }, [repository, runId, applyGraph]);
  const view: Load<PipelineRunGraph> | null = currentKey ? (graph?.key === currentKey ? graph.load : { kind: "loading" }) : null;
  const selectedId = selected && selected.key === currentKey ? selected.id : null;
  const live = view?.kind === "ready" && LIVE.has(view.data.run.status);
  useEffect(() => {
    if (!live || !repository || !runId) return;
    const timer = setInterval(() => { if (document.visibilityState === "visible") reloadGraph(repository, runId); }, POLL_MS);
    return () => clearInterval(timer);
  }, [live, repository, runId, reloadGraph]);

  const ready = list.kind === "ready" ? list.data : null;
  const runs = ready?.runs ?? [];
  const unlisted = runId && !runs.some(r => r.id === runId) ? runId : null;
  const record = runId && repository ? records?.find(r => r.workflowRunId === String(runId) && r.repositoryFullName.toLowerCase() === repository.toLowerCase()) : undefined;
  const note = ready && ready.repositories.length > 1 ? repositoryChoiceNote(ready.chosenBecause) : null;

  return (
    <section className="run-map glass-card" aria-labelledby="run-map-title">
      <header className="run-map-head">
        <div>
          <h2 id="run-map-title">Live pipeline runs</h2>
          <p>Every stage of your CI run, with gated stages decided here.</p>
        </div>
        {ready && ready.repositories.length > 0 && (
          <div className="run-map-pickers">
            {ready.repositories.length > 1
              ? <select aria-label="Repository" value={repository ?? ""} onChange={e => pickRepository(e.target.value)}>
                  {ready.repositories.map(r => <option key={r} value={r}>{r}</option>)}
                </select>
              : <span className="run-map-repo" aria-label="Repository">{repository}</span>}
            {runs.length > 0 && <select aria-label="Run" value={runId ?? ""} onChange={e => { pinned.current = null; setRunId(Number(e.target.value)); }}>
              {unlisted ? <option value={unlisted}>{`Run ${unlisted} (opened from history)`}</option> : null}
              {runs.map(r => <option key={r.id} value={r.id}>{`${LABEL[r.status]} · ${r.workflowName}${r.runNumber ? ` #${r.runNumber}` : ""} · ${r.title}`}</option>)}
            </select>}
            <button type="button" className="btn-secondary" onClick={() => { reloadList(repository); if (repository && runId) reloadGraph(repository, runId); }}>Refresh</button>
          </div>
        )}
      </header>
      {(note || (record && onOpenRecord)) && <p className="run-map-note">{note}{note && record && onOpenRecord ? " " : null}{record && onOpenRecord ? <>V19 dispatched this run. <button type="button" className="link" onClick={() => onOpenRecord(record.id)}>See its deploy record</button></> : null}</p>}
      {list.kind === "loading" && <p className="run-map-note">Loading runs…</p>}
      {list.kind === "error" && <Notice onRetry={() => reloadList(repository)}>{ERRORS[list.error] ?? "Runs could not be loaded."}</Notice>}
      {ready && !ready.repositories.length && <p className="run-map-note">No GitHub repositories are connected yet. Connect GitHub and your runs appear here.{onConnectGithub && <> <button type="button" className="btn-secondary ml-2" onClick={onConnectGithub}>Connect GitHub</button></>}</p>}
      {ready && ready.repositories.length > 0 && !runs.length && !unlisted && <p className="run-map-note">No workflow runs yet in this repository.</p>}
      {view?.kind === "loading" && <p className="run-map-note">Reading the run from GitHub…</p>}
      {view?.kind === "error" && <Notice onRetry={() => repository && runId && reloadGraph(repository, runId)}>{ERRORS[view.error] ?? "This run could not be read."}</Notice>}
      {view?.kind === "ready" && repository && currentKey && <RunView graph={view.data} repository={repository} selected={selectedId} onSelect={id => setSelected(id ? { key: currentKey, id } : null)} onDecided={() => reloadGraph(repository, view.data.run.id)} onRunChanged={() => { reloadList(repository); reloadGraph(repository, view.data.run.id); }} />}
    </section>
  );
}

function RunView({ graph, repository, selected, onSelect, onDecided, onRunChanged }: { graph: PipelineRunGraph; repository: string; selected: string | null; onSelect: (id: string | null) => void; onDecided: () => void; onRunChanged: () => void }) {
  const run = graph.run;
  const [mode, setMode] = useState<RunViewMode>("flight");
  const modes = RUN_VIEW_MODES.filter(m => m !== "layers" || layersAvailable(graph));
  const [focusJob, setFocusJob] = useState<number | null>(null);
  const selectNode = (id: string | null) => { setFocusJob(null); onSelect(id); };
  const selectJob = (nodeId: string, jobId: number) => { setFocusJob(jobId); onSelect(nodeId); };
  const titleOf = (id: string) => graph.nodes.find(n => n.id === id)?.title ?? id;
  const notes = graph.insights.annotations;
  const pending = [...graph.nodes.flatMap(n => n.gates.map(gate => ({ gate, stage: n.title as string | null }))), ...graph.runGates.map(gate => ({ gate, stage: null }))].filter(x => x.gate.state === "pending");
  const node = graph.nodes.find(n => n.id === selected) ?? null;
  const regressions = graph.insights.regressions ?? [];
  return (
    <div className="run-map-body">
      {run.actions?.length ? <RunActions actions={run.actions} runId={run.id} repository={repository} onDone={onRunChanged} /> : null}
      <dl className="run-map-stats">
        <div><dt>Run</dt><dd><Icon status={run.status} />{run.workflowName}{run.runNumber ? ` #${run.runNumber}` : ""}</dd><dd className="sub">{[run.actor, run.branch, run.commit?.slice(0, 7)].filter(Boolean).join(" · ")}</dd></div>
        <div><dt>Status</dt><dd>{LABEL[run.status]}</dd>{run.attempt && run.attempt > 1 ? <dd className="sub">Attempt {run.attempt}</dd> : null}</div>
        <div><dt>Total duration</dt><dd>{formatRunDuration(run.durationMs)}</dd><dd className="sub">{run.baselineMs ? `Usually ${formatRunDuration(run.baselineMs)} · last ${graph.insights.baselineRuns} green runs` : graph.insights.criticalPathMs ? `Critical path ${formatRunDuration(graph.insights.criticalPathMs)}` : "–"}</dd></div>
        <div><dt>Machine wait</dt><dd>{formatRunDuration(graph.insights.longestQueueMs || null)}</dd><dd className="sub">Longest wait for a runner</dd></div>
        <div><dt>Waiting on people</dt><dd>{formatRunDuration(graph.insights.approvalWaitMs || null)}</dd><dd className="sub">{graph.insights.pendingGates ? `${graph.insights.pendingGates} open` : "No open gates"}</dd></div>
        <div><dt>Artifacts</dt><dd>{run.artifacts ?? "–"}</dd>{run.url ? <dd className="sub"><ExternalLink href={run.url}>Open on GitHub</ExternalLink></dd> : null}</div>
      </dl>
      {run.evidence?.length || notes?.failure || notes?.warning ? (
        <p className="run-map-evidence-row">
          {run.evidence?.length ? <><span className="sub">Evidence from this run</span><EvidenceChips items={run.evidence} /></> : null}
          {notes?.failure ? <span className="run-map-count" data-level="failure">{notes.failure} error{notes.failure === 1 ? "" : "s"}</span> : null}
          {notes?.warning ? <span className="run-map-count" data-level="warning">{notes.warning} warning{notes.warning === 1 ? "" : "s"}</span> : null}
        </p>
      ) : null}
      {regressions.length > 0 && (
        <p className="run-map-slower">
          Slower than usual: {regressions.slice(0, 3).map((r, i) => <span key={r.nodeId}>{i ? "; " : ""}<button type="button" className="link" onClick={() => selectNode(r.nodeId)}>{titleOf(r.nodeId)}</button> took {formatRunDuration(r.durationMs)}, usually {formatRunDuration(r.baselineMs)}</span>)}.
        </p>
      )}
      {pending.map(({ gate, stage }) => <GateCard key={`${gate.kind}:${gate.requestId ?? gate.environment}`} gate={gate} stage={stage} runId={run.id} repository={repository} onDecided={onDecided} />)}
      <div className="run-map-split">
      <JobList graph={graph} selected={selected} focusJob={focusJob} onSelect={selectNode} onSelectJob={selectJob} />
      <div className="run-map-canvas-wrap">
        <p className="run-map-legend">
          <code>{run.workflowPath?.split("/").pop() ?? run.workflowName}</code>
          {run.event && <span>on: {run.event}</span>}
          {mode === "map" && graph.insights.criticalPath.length > 1 && <span><span className="run-map-critical-key" aria-hidden="true" />Critical path</span>}
          {!graph.layoutFromWorkflow && <span>Workflow file unavailable; stages shown in start order.</span>}
          {LIVE.has(run.status) && <span className="live">Live · updates every 5s</span>}
          <span role="group" aria-label="View" className="run-map-toggle">
            {modes.map(m => <button key={m} type="button" aria-pressed={mode === m} title={RUN_VIEW_HINT[m]} onClick={() => setMode(m)}>{RUN_VIEW_LABEL[m]}</button>)}
          </span>
        </p>
        {mode === "flight" || (mode === "layers" && modes.includes("layers")) ? <PipelineFlight graph={graph} view={mode} selected={selected} onSelect={selectNode} /> : mode === "timeline" ? <div className="run-map-scroll"><Timeline graph={graph} selected={selected} onSelect={selectNode} /></div> : <Canvas graph={graph} selected={selected} onSelect={selectNode} onSelectJob={selectJob} />}
      </div>
      </div>
      {node && <NodeDetail node={node} focusJob={focusJob} runId={run.id} repository={repository} canRerun={Boolean(run.canRerunJobs)} onClose={() => selectNode(null)} onRunChanged={onRunChanged} />}
      {run.artifactList?.length ? (
        <section className="run-map-detail" aria-label="Artifacts">
          <header><h3>Artifacts</h3><span className="sub">Produced during this run</span>{run.url ? <ExternalLink href={`${run.url}#artifacts`}>Download on GitHub</ExternalLink> : null}</header>
          <ul>{run.artifactList.map(a => <li key={a.name}><span className="title mono" data-expired={a.expired ? "true" : undefined}>{a.name}</span>{a.expired && <span className="sub">expired</span>}<span className="time">{formatBytes(a.sizeBytes)}</span></li>)}</ul>
        </section>
      ) : null}
    </div>
  );
}

type Placed = { x: number; y: number; h: number };

/** Positions per column with each stage's own height, so an expanded matrix pushes only its column down. */
function placeNodes(graph: PipelineRunGraph, expanded: Set<string>) {
  const pos = new Map<string, Placed>();
  const byColumn = new Map<number, PipelineNode[]>();
  for (const n of graph.nodes) byColumn.set(n.column, [...(byColumn.get(n.column) ?? []), n]);
  let height = 0;
  for (const [column, nodes] of byColumn) {
    let y = PAD + TAB_H;
    for (const n of [...nodes].sort((a, b) => a.row - b.row)) {
      const h = NODE_H + (n.evidence?.length ? EVIDENCE_H : 0) + (expanded.has(n.id) ? n.jobs.length * JOB_ROW_H + 8 : 0);
      pos.set(n.id, { x: PAD + column * COL_W, y, h });
      y += h + GAP_Y + TAB_H;
      height = Math.max(height, y);
    }
  }
  const cols = Math.max(1, ...graph.nodes.map(n => n.column + 1));
  return { pos, width: PAD * 2 + (cols - 1) * COL_W + NODE_W, height: Math.max(height - GAP_Y - TAB_H + PAD + 36, 140) };
}

const MIN_ZOOM = 0.3;
const MIN_BOX_H = 180;
const MAX_BOX_H = 608;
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

function Canvas({ graph, selected, onSelect, onSelectJob }: { graph: PipelineRunGraph; selected: string | null; onSelect: (id: string | null) => void; onSelectJob: (nodeId: string, jobId: number) => void }) {
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());
  // null = follow the panel: the whole map fits its width, centred. +/- switch to a fixed zoom.
  const [manualZoom, setManualZoom] = useState<number | null>(null);
  const frame = useRef<HTMLDivElement>(null);
  const frameWidth = useElementWidth(frame);
  const { pos, width, height } = useMemo(() => placeNodes(graph, expanded), [graph, expanded]);
  const critical = useMemo(() => { const p = graph.insights.criticalPath; return new Set(p.slice(1).map((id, i) => `${p[i]}>${id}`)); }, [graph.insights.criticalPath]);
  const toggle = (id: string) => setExpanded(cur => { const next = new Set(cur); if (next.has(id)) next.delete(id); else next.add(id); return next; });
  const fitZoom = frameWidth > 0 ? Math.max(MIN_ZOOM, Math.min(1, (frameWidth - 24) / width)) : 1;
  const zoom = manualZoom ?? fitZoom;
  const fit = () => setManualZoom(null);
  const zoomBy = (d: number) => setManualZoom(z => Math.round(Math.max(MIN_ZOOM, Math.min(1.6, (z ?? fitZoom) + d)) * 10) / 10);
  // The box keeps the fitted height whatever the zoom, so the controls stay in the bottom-right corner.
  const boxHeight = Math.round(Math.min(MAX_BOX_H, Math.max(MIN_BOX_H, height * fitZoom + ZOOM_BAR_H)));
  return (
    <div className="run-map-canvas-frame">
      <div ref={frame} className="run-map-scroll" style={{ height: boxHeight }}>
        <div className="run-map-canvas-centre" style={{ width: width * zoom, height: height * zoom }}>
          <div className="run-map-canvas" style={{ width, height, transform: zoom === 1 ? undefined : `scale(${zoom})` }}>
            <svg aria-hidden="true" width={width} height={height}>
              {graph.edges.map(e => {
                const a = pos.get(e.from), b = pos.get(e.to);
                if (!a || !b) return null;
                const x1 = a.x + NODE_W, y1 = a.y + NODE_H / 2, x2 = b.x, y2 = b.y + NODE_H / 2, mid = (x1 + x2) / 2;
                const hot = critical.has(`${e.from}>${e.to}`) ? "true" : undefined;
                return <g key={`${e.from}>${e.to}`} data-critical={hot}><path d={`M${x1} ${y1} C${mid} ${y1} ${mid} ${y2} ${x2} ${y2}`} /><circle cx={x1} cy={y1} r={3} /><circle cx={x2} cy={y2} r={3} /></g>;
              })}
            </svg>
            {graph.nodes.map(n => <StageNode key={n.id} node={n} at={pos.get(n.id)!} graph={graph} selected={selected === n.id} expanded={expanded.has(n.id)} onSelect={onSelect} onSelectJob={onSelectJob} onToggle={() => toggle(n.id)} />)}
          </div>
        </div>
      </div>
      <div role="group" aria-label="Zoom" className="run-map-zoom">
        <button type="button" aria-label="Fit to view" title="Fit to view" onClick={fit}>⤢</button>
        <button type="button" aria-label="Zoom out" title="Zoom out" onClick={() => zoomBy(-0.1)}>−</button>
        <button type="button" aria-label="Zoom in" title="Zoom in" onClick={() => zoomBy(0.1)}>+</button>
      </div>
    </div>
  );
}

function StageNode({ node: n, at, graph, selected, expanded, onSelect, onSelectJob, onToggle }: { node: PipelineNode; at: Placed; graph: PipelineRunGraph; selected: boolean; expanded: boolean; onSelect: (id: string | null) => void; onSelectJob: (nodeId: string, jobId: number) => void; onToggle: () => void }) {
  const done = n.jobs.filter(j => j.status === "success" || j.status === "skipped" || j.status === "failed" || j.status === "cancelled").length;
  const gate = n.gates.find(g => g.state === "pending") ?? n.gates[n.gates.length - 1];
  const slower = graph.insights.regressions?.find(r => r.nodeId === n.id);
  const pendingGate = gate?.state === "pending";
  const group = n.jobs.length > 1;
  const waiting = n.jobs.map(jobWaiting).find(Boolean) ?? (n.jobs.length ? null : n.waitReason ?? null);
  const now = !group && n.status === "running" ? n.jobs[0]?.currentStep ?? null : null;
  return (
    <div className="run-map-node" data-status={n.status} data-gated={pendingGate ? "true" : undefined} data-selected={selected ? "true" : undefined} style={{ left: at.x, top: at.y, width: NODE_W, height: at.h }}>
      {gate ? <span className="run-map-tab" data-gate={gate.state}>{gate.kind === "v19_approval" ? "V19 approval" : "Environment"} · {gate.environment}{GATE_WORD[gate.state] ? ` · ${GATE_WORD[gate.state]}` : ""}</span>
        : group ? <span className="run-map-tab">Matrix: {n.group ? `${n.group.title} / ` : ""}{n.title}</span>
        : n.group ? <span className="run-map-tab" data-reusable="true" title={`Runs inside the reusable workflow ${n.group.workflow}`}>↳ {n.group.title}</span> : null}
      <button type="button" className="head" aria-pressed={selected} style={{ height: NODE_H }} onClick={() => onSelect(selected ? null : n.id)}
        aria-label={`${n.group ? `${n.group.title} / ` : ""}${n.title}: ${LABEL[n.status]}${waiting ? `, ${waiting}` : ""}${n.durationMs ? `, ${formatRunDuration(n.durationMs)}` : ""}${slower ? `, ${formatRunDuration(slower.deltaMs)} slower than usual` : ""}${pendingGate ? ", waiting for approval" : ""}`}>
        <span className="row"><Icon status={n.status} /><span className="title" title={n.title}>{group ? `${done}/${n.jobs.length} jobs completed` : n.title}</span><span className={`time${slower ? " slower" : ""}`} title={n.baselineMs ? `Usually ${formatRunDuration(n.baselineMs)}` : undefined}>{formatRunDuration(n.durationMs)}</span></span>
        <span className={`meta${n.failedStep ? " failed" : waiting ? " waiting" : slower ? " slower" : now ? " now" : ""}${group ? " grouped" : ""}`}>
          {n.failedStep ? `Failed at: ${n.failedStep}`
            : waiting ? waiting
            : slower ? `+${formatRunDuration(slower.deltaMs)} vs usual ${formatRunDuration(slower.baselineMs)}`
            : now ? `Now: ${now}`
            : group ? n.title
            : n.environment ? `Environment · ${n.environment}` : LABEL[n.status]}
        </span>
      </button>
      {group && <button type="button" className="run-map-expand" aria-expanded={expanded} onClick={onToggle}>{expanded ? "Hide jobs" : "Show all jobs"}</button>}
      {n.evidence?.length ? <div className="run-map-node-evidence" style={{ height: EVIDENCE_H }}><EvidenceChips items={n.evidence} /></div> : null}
      {expanded && <ul className="run-map-node-jobs">{n.jobs.map(j => <li key={j.id} style={{ height: JOB_ROW_H }}><button type="button" title={jobWaiting(j) ?? (j.currentStep ? `Now: ${j.currentStep}` : j.name)} onClick={() => onSelectJob(n.id, j.id)}><Icon status={j.status} /><span className="title">{shortJobName(n, j)}</span><span className="time">{formatRunDuration(j.durationMs)}</span></button></li>)}</ul>}
    </div>
  );
}

/** Every job of the run, like a table of contents, grouped by reusable workflow; picks the job on the map. */
function JobList({ graph, selected, focusJob, onSelect, onSelectJob }: { graph: PipelineRunGraph; selected: string | null; focusJob: number | null; onSelect: (id: string | null) => void; onSelectJob: (nodeId: string, jobId: number) => void }) {
  let lastGroup: string | null = null;
  const rows: React.ReactNode[] = [];
  for (const n of graph.nodes) {
    if (n.group && n.group.id !== lastGroup) rows.push(<li key={`g${n.group.id}`} className="run-map-jobs-group" title={`Reusable workflow ${n.group.workflow}`}>{n.group.title}</li>);
    lastGroup = n.group?.id ?? null;
    const nested = n.group ? "true" : undefined;
    if (!n.jobs.length) {
      rows.push(<li key={`n${n.id}`} data-nested={nested}><button type="button" aria-current={selected === n.id ? "true" : undefined} onClick={() => onSelect(selected === n.id ? null : n.id)}><Icon status={n.status} /><span className="title">{n.title}{n.waitReason ? <small>{n.waitReason}</small> : null}</span></button></li>);
      continue;
    }
    for (const j of n.jobs) {
      const current = selected === n.id && (focusJob === j.id || (focusJob === null && n.jobs.length === 1));
      const sub = jobWaiting(j) ?? (j.status === "running" && j.currentStep ? `Now: ${j.currentStep}` : j.failedStep ? `Failed at: ${j.failedStep}` : null);
      rows.push(<li key={`j${n.id}:${j.id}`} data-nested={nested}><button type="button" aria-current={current ? "true" : undefined} onClick={() => (current ? onSelect(null) : onSelectJob(n.id, j.id))}><Icon status={j.status} /><span className="title">{shortJobName(n, j)}{sub ? <small data-failed={j.failedStep ? "true" : undefined}>{sub}</small> : null}</span></button></li>);
    }
  }
  return (
    <nav aria-label="All jobs" className="run-map-jobs">
      <p className="sub">All jobs</p>
      <ul>{rows}</ul>
    </nav>
  );
}

function NodeDetail({ node, focusJob, runId, repository, canRerun, onClose, onRunChanged }: { node: PipelineNode; focusJob: number | null; runId: number; repository: string; canRerun: boolean; onClose: () => void; onRunChanged: () => void }) {
  const [open, setOpen] = useState<Set<number>>(() => new Set());
  const isOpen = (j: PipelineJob) => open.has(j.id) || j.id === focusJob || node.jobs.length === 1;
  const toggle = (id: number) => setOpen(cur => { const next = new Set(cur); if (next.has(id)) next.delete(id); else next.add(id); return next; });
  return (
    <section className="run-map-detail" aria-label={`${node.title} jobs`}>
      <header><Icon status={node.status} /><h3>{node.group ? <span className="sub">{node.group.title} / </span> : null}{node.title}</h3><span className="sub">{LABEL[node.status]}</span><button type="button" className="btn-secondary" onClick={onClose}>Close</button></header>
      <p className="sub">
        {node.durationMs !== null ? `Took ${formatRunDuration(node.durationMs)}` : "Not started"}
        {node.baselineMs != null ? ` · usually ${formatRunDuration(node.baselineMs)}` : ""}
        {node.queuedMs ? ` · waited ${formatRunDuration(node.queuedMs)} for a machine` : ""}
        {node.environment ? ` · environment ${node.environment}` : ""}
        {node.group ? ` · reusable workflow ${node.group.workflow}` : ""}
      </p>
      <ul className="run-map-job-list">
        {node.jobs.length === 0 && <li className="sub">{node.waitReason ?? "GitHub has not started this stage yet."}</li>}
        {node.jobs.map(j => <JobPanel key={j.id} node={node} job={j} open={isOpen(j)} onToggle={() => toggle(j.id)} runId={runId} repository={repository} canRerun={canRerun} onRunChanged={onRunChanged} />)}
      </ul>
      {node.gates.filter(g => g.state !== "pending").map(g => <p key={`${g.kind}:${g.requestId ?? g.environment}`} className="sub">{g.kind === "v19_approval" ? "V19 approval" : "GitHub environment"} for {g.environment}: {g.state}{g.note ? ` · “${g.note}”` : ""}</p>)}
    </section>
  );
}

const ANNOTATION_WORD: Record<PipelineAnnotation["level"], string> = { failure: "Error", warning: "Warning", notice: "Notice" };

/** One job: where it runs or why it waits, what GitHub flagged, and every step with its own log. */
function JobPanel({ node, job, open, onToggle, runId, repository, canRerun, onRunChanged }: { node: PipelineNode; job: PipelineJob; open: boolean; onToggle: () => void; runId: number; repository: string; canRerun: boolean; onRunChanged: () => void }) {
  const steps = job.steps ?? [];
  const annotations = job.annotations ?? [];
  const [openSteps, setOpenSteps] = useState<Set<number>>(() => new Set());
  const failedStep = steps.find(s => s.status === "failed")?.number ?? null;
  const stepOpen = (s: PipelineStep) => openSteps.has(s.number) || (s.number === failedStep && !openSteps.has(-s.number));
  const toggleStep = (s: PipelineStep) => setOpenSteps(cur => {
    const next = new Set(cur);
    if (stepOpen(s)) { next.delete(s.number); if (s.number === failedStep) next.add(-s.number); } else { next.add(s.number); next.delete(-s.number); }
    return next;
  });
  const waiting = jobWaiting(job);
  const meta = [
    job.labels?.length ? `Runs on ${job.labels.join(", ")}` : null,
    job.runner ? `machine ${job.runner}` : null,
    job.queuedMs != null && job.queuedMs >= 1000 && job.status !== "queued" ? `waited ${formatRunDuration(job.queuedMs)} for it` : null,
  ].filter(Boolean).join(" · ");
  return (
    <li className="run-map-job" data-open={open ? "true" : undefined}>
      <div className="row">
        <button type="button" className="run-map-job-head" aria-expanded={open} onClick={onToggle}>
          <span className="chevron" aria-hidden="true">▶</span>
          <Icon status={job.status} />
          <span className="title">{shortJobName(node, job)}</span>
          <span className="time">{formatRunDuration(job.durationMs)}</span>
        </button>
        {canRerun && <RerunJobButton job={job} runId={runId} repository={repository} onDone={onRunChanged} />}
        {job.url && <ExternalLink href={job.url}>GitHub</ExternalLink>}
      </div>
      {open && (
        <div className="run-map-job-body">
          {waiting && <p role="status" className="run-map-wait">{waiting}{job.queuedMs ? ` · ${formatRunDuration(job.queuedMs)} so far` : ""}</p>}
          {meta && <p className="sub">{meta}</p>}
          {annotations.length > 0 && (
            <ul aria-label="Errors and warnings" className="run-map-annotations">
              {annotations.map((a, i) => <li key={i} data-level={a.level}><strong>{ANNOTATION_WORD[a.level]}</strong>{a.path && <code>{a.path}{a.line ? `:${a.line}` : ""}</code>}<span>{a.title ? `${a.title}: ` : ""}{a.message}</span></li>)}
            </ul>
          )}
          {steps.length > 0 ? (
            <ol aria-label={`Steps of ${job.name}`} className="run-map-steps">
              {steps.map(st => {
                const idle = st.status === "pending" || st.status === "queued";
                return (
                  <li key={st.number}>
                    <button type="button" aria-expanded={stepOpen(st)} disabled={idle} onClick={() => toggleStep(st)} data-status={st.status}>
                      <span className="chevron" aria-hidden="true">{idle ? "" : "▶"}</span>
                      <Icon status={st.status} />
                      <span className="title">{st.name}</span>
                      <span className="time">{st.status === "skipped" ? "skipped" : formatRunDuration(st.durationMs)}</span>
                    </button>
                    {stepOpen(st) && <StepLog job={job} step={st} runId={runId} repository={repository} />}
                  </li>
                );
              })}
            </ol>
          ) : <p className="sub">{waiting ? "Steps appear once a machine picks the job up." : "GitHub reported no steps for this job."}</p>}
        </div>
      )}
    </li>
  );
}

/** One step's own log, read again every few seconds while the step is still running. */
function StepLog({ job, step, runId, repository }: { job: PipelineJob; step: PipelineStep; runId: number; repository: string }) {
  const [log, setLog] = useState<Load<PipelineJobLog>>({ kind: "loading" });
  const running = step.status === "running";
  useEffect(() => {
    let alive = true;
    const load = () => void fetchStepLog(repository, runId, job.id, step.number).then(r => { if (alive) setLog(prev => r.ok ? { kind: "ready", data: r.data } : prev.kind === "ready" ? prev : { kind: "error", error: r.error }); });
    load();
    if (!running) return () => { alive = false; };
    const timer = setInterval(() => { if (document.visibilityState === "visible") load(); }, POLL_MS);
    return () => { alive = false; clearInterval(timer); };
  }, [repository, runId, job.id, step.number, running, step.completedAt]);
  if (log.kind === "loading") return <p role="status" className="craft-loading">Reading this step's log from GitHub…</p>;
  if (log.kind === "error") return <p role="alert" className="sub run-map-log-note">{log.error === "log_unavailable" && running ? "GitHub has not published this step's output yet. V19 checks again every 5 seconds." : ERRORS[log.error] ?? "The log could not be read."}</p>;
  return <LogView data={log.data} step={step} running={running} jobUrl={job.url} />;
}

/** A step's log with find, copy and a link to GitHub's full log. */
function LogView({ data, step, running, jobUrl }: { data: PipelineJobLog; step: PipelineStep; running: boolean; jobUrl: string | null }) {
  const [query, setQuery] = useState("");
  const [copied, setCopied] = useState(false);
  const needle = query.trim().toLowerCase();
  const shown = needle ? data.lines.filter(l => l.toLowerCase().includes(needle)) : data.lines;
  const copy = () => void Promise.resolve().then(() => navigator.clipboard.writeText(data.lines.join("\n"))).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500); }, () => undefined);
  return (
    <div className="run-map-log">
      {data.errors.length > 0 && <ul aria-label="Errors" className="run-map-log-errors">{data.errors.map((e, i) => <li key={i}>{e}</li>)}</ul>}
      {data.warnings?.length ? <ul aria-label="Warnings" className="run-map-log-warnings">{data.warnings.map((e, i) => <li key={i}>{e}</li>)}</ul> : null}
      {data.lines.length > 0 && (
        <div className="run-map-log-tools">
          <input type="search" aria-label={`Find in the log of ${step.name}`} placeholder="Find in this step's log" value={query} onChange={e => setQuery(e.target.value)} />
          {needle && <span className="sub" role="status">{shown.length} matching line{shown.length === 1 ? "" : "s"}</span>}
          <button type="button" className="btn-secondary" onClick={copy}>{copied ? "Copied" : "Copy"}</button>
          {jobUrl && <ExternalLink href={jobUrl}>Full log on GitHub</ExternalLink>}
        </div>
      )}
      <pre aria-label={`Log of step ${step.name}`}>{data.truncated && !needle ? "…\n" : ""}{shown.join("\n") || (needle ? "No line matches." : running ? "No output yet." : "This step wrote no output.")}</pre>
      {data.truncated && <p className="sub">Showing the last {data.lines.length} lines of this step.</p>}
      {running && <p className="sub live">Live · refreshes every 5s</p>}
    </div>
  );
}

function RerunJobButton({ job, runId, repository, onDone }: { job: PipelineJob; runId: number; repository: string; onDone: () => void }) {
  const [armed, setArmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const go = async () => {
    if (!armed) { setArmed(true); setMessage(null); return; }
    setArmed(false); setBusy(true);
    const result = await sendRerunJob(repository, runId, job.id);
    setBusy(false);
    setMessage(result.ok ? "Running again." : ERRORS[result.error] ?? "GitHub did not accept the request.");
    if (result.ok) onDone();
  };
  return (
    <>
      {message && <span role="status" className="sub">{message}</span>}
      <button type="button" className={armed ? "btn-secondary armed" : "btn-secondary"} disabled={busy} aria-label={`Re-run job ${job.name}`} onClick={() => void go()} onBlur={() => setArmed(false)}>{busy ? "Starting…" : armed ? "Confirm re-run" : "Re-run job"}</button>
    </>
  );
}

function RunActions({ actions, runId, repository, onDone }: { actions: PipelineRunAction[]; runId: number; repository: string; onDone: () => void }) {
  const [armed, setArmed] = useState<PipelineRunAction | null>(null);
  const [busy, setBusy] = useState<PipelineRunAction | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [debug, setDebug] = useState(false);
  const canRerun = actions.some(a => a !== "cancel");
  const run = async (action: PipelineRunAction) => {
    // Two clicks: the first arms the button, the second sends. No dialogs.
    if (armed !== action) { setArmed(action); setMessage(null); return; }
    setArmed(null); setBusy(action);
    const result = await sendRunAction(repository, runId, action, debug);
    setBusy(null);
    setMessage(result.ok ? `${ACTION_LABEL[action].done}${debug && action !== "cancel" ? " Debug logs are on for this attempt." : ""}` : ERRORS[result.error] ?? "GitHub did not accept the request.");
    if (result.ok || result.error === "run_already_finished" || result.error === "run_still_running") onDone();
  };
  return (
    <div className="run-map-actions">
      {actions.map(a => (
        <button key={a} type="button" className={armed === a ? `btn-secondary armed${a === "cancel" ? " danger" : ""}` : "btn-secondary"} disabled={busy !== null} onClick={() => void run(a)} onBlur={() => setArmed(cur => cur === a ? null : cur)}>
          {busy === a ? ACTION_LABEL[a].busy : armed === a ? ACTION_LABEL[a].confirm : ACTION_LABEL[a].idle}
        </button>
      ))}
      {canRerun && <label className="run-map-debug"><input type="checkbox" checked={debug} onChange={e => setDebug(e.target.checked)} disabled={busy !== null} />With debug logs</label>}
      {message && <p role="status" className="sub">{message}</p>}
    </div>
  );
}

const TL_LABEL_W = 180;

/** Gantt view: when each stage ran, how they overlapped, and where "usual" would have ended. */
function Timeline({ graph, selected, onSelect }: { graph: PipelineRunGraph; selected: string | null; onSelect: (id: string | null) => void }) {
  const rows = graph.nodes.filter(n => n.startOffsetMs != null).sort((a, b) => a.startOffsetMs! - b.startOffsetMs! || a.column - b.column);
  const notRun = graph.nodes.filter(n => n.startOffsetMs == null);
  const total = Math.max(1, graph.run.durationMs ?? 0, ...rows.map(n => Math.max(n.endOffsetMs ?? 0, (n.startOffsetMs ?? 0) + (n.baselineMs ?? 0))));
  const pct = (v: number) => `${Math.min(100, (v / total) * 100)}%`;
  return (
    <div className="run-map-timeline">
      <div className="ticks" style={{ marginLeft: TL_LABEL_W }}>
        {[0, 0.25, 0.5, 0.75, 1].map(t => <span key={t} style={{ left: `${t * 100}%` }}>{formatRunDuration(total * t)}</span>)}
      </div>
      <ul>
        {rows.map(n => {
          const start = n.startOffsetMs!;
          const end = n.endOffsetMs ?? start;
          const usualEnd = n.baselineMs != null ? start + n.baselineMs : null;
          return (
            <li key={n.id}>
              <button type="button" aria-pressed={selected === n.id} onClick={() => onSelect(selected === n.id ? null : n.id)}
                aria-label={`${n.title}: started ${formatRunDuration(start)} in, took ${formatRunDuration(n.durationMs)}${n.baselineMs != null ? `, usually ${formatRunDuration(n.baselineMs)}` : ""}`}>
                <span className="label" style={{ width: TL_LABEL_W }}><Icon status={n.status} /><span className="title">{n.title}</span></span>
                <span className="track">
                  <span className="bar" data-status={n.status} style={{ left: pct(start), width: `max(2px, calc(${pct(end)} - ${pct(start)}))` }} />
                  {usualEnd !== null && <span className="usual" title={`Usually ends here (${formatRunDuration(n.baselineMs)})`} style={{ left: pct(usualEnd) }} />}
                  <span className="time" style={{ left: `calc(${pct(end)} + 6px)` }}>{formatRunDuration(n.durationMs)}</span>
                </span>
              </button>
            </li>
          );
        })}
      </ul>
      {notRun.length > 0 && <p className="sub">Not run: {notRun.map(n => n.title).join(", ")}</p>}
      <p className="sub">The thin white mark shows where a stage usually ends, from recent successful runs.</p>
    </div>
  );
}

function GateCard({ gate, stage, runId, repository, onDecided }: { gate: PipelineGate; stage: string | null; runId: number; repository: string; onDecided: () => void }) {
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState<"approve" | "reject" | null>(null);
  const [message, setMessage] = useState<{ text: string; link?: string } | null>(null);
  const decide = async (decision: "approve" | "reject") => {
    if (decision === "reject" && !note.trim()) { setMessage({ text: ERRORS.note_required }); return; }
    setBusy(decision); setMessage(null);
    const result = await desktopClient.decidePipelineGate(runId, { repository, decision, note, gate: gate.kind === "v19_approval" ? { kind: "v19_approval", requestId: gate.requestId ?? "" } : { kind: "github_environment", environment: gate.environment } });
    setBusy(null);
    if (!result.ok) { setMessage({ text: ERRORS[result.error] ?? humanError(result.error, "The decision was not recorded."), link: result.error === "v19_not_protection_rule" ? `https://github.com/${repository}/settings/environments` : undefined }); return; }
    setMessage({ text: result.data.state === "first_approval_recorded" ? "First approval recorded. A second owner or admin must approve." : decision === "approve" ? "Approved. The run continues." : "Rejected. The run stops at this stage." });
    onDecided();
  };
  return (
    <div className="run-map-gate" role="region" aria-label={`Approval for ${gate.environment}`}>
      <div className="text">
        <p className="lead">{stage ? `${stage} is waiting` : "This run is waiting"} for approval to {gate.environment}</p>
        <p className="sub">{gate.kind === "v19_approval" ? (gate.awaitingSecondApprover ? "One approval recorded. This lane needs a second, different owner or admin." : gate.summary ?? "The pipeline asked V19 for permission.") : `GitHub is holding this job for the ${gate.environment} environment${gate.reviewers?.length ? `. GitHub reviewers: ${gate.reviewers.join(", ")}` : ""}.`}</p>
      </div>
      <div className="actions">
        <input aria-label="Note (required to reject)" placeholder="Note (required to reject)" value={note} maxLength={900} onChange={e => setNote(e.target.value)} />
        <button type="button" className="btn-secondary" disabled={busy !== null} onClick={() => void decide("reject")}>{busy === "reject" ? "Rejecting…" : "Reject"}</button>
        <button type="button" className="btn-primary" disabled={busy !== null} onClick={() => void decide("approve")}>{busy === "approve" ? "Approving…" : "Approve"}</button>
      </div>
      {message && <p role="status" className="sub">{message.text}{message.link ? <> <ExternalLink href={message.link}>Open environment settings</ExternalLink></> : null}</p>}
    </div>
  );
}
