import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ExternalLink } from "./Primitives";
import { desktopClient, type PipelineGate, type PipelineJob, type PipelineJobLog, type PipelineNode, type PipelineEvidence, type PipelineEvidenceKind, type PipelineNodeStatus, type PipelineRunAction, type PipelineRunGraph, type PipelineRunList } from "../lib/desktopClient";
import "./PipelineRunMap.css";

/**
 * Live pipeline run map. The build runs on GitHub Actions; the desktop app shows every
 * stage, job, duration and artifact of the run and lets owners and admins decide gated
 * stages, read why a job failed, and re-run or cancel the run without opening GitHub.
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
  run_still_running: "The run is still going. Cancel it first, or wait for it to finish.",
  run_already_finished: "The run already finished. The map has been refreshed.",
  v19_cannot_control_runs: "GitHub refused. The V19 GitHub App needs Actions read and write access on this repository.",
  job_not_in_run: "That job does not belong to this run.",
  log_unavailable: "GitHub no longer keeps this log (logs expire after the repository's retention period).",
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
  return Promise.resolve().then(() => desktopClient.pipelineRuns(repo)).catch(() => ({ ok: false as const, error: "github_unavailable" }));
}
function fetchRunGraph(repo: string, id: number) {
  return Promise.resolve().then(() => desktopClient.pipelineRun(repo, id)).catch(() => ({ ok: false as const, error: "github_unavailable" }));
}
function fetchJobLog(repo: string, runId: number, jobId: number) {
  return Promise.resolve().then(() => desktopClient.pipelineJobLog(repo, runId, jobId)).catch(() => ({ ok: false as const, error: "github_unavailable" }));
}
function sendRunAction(repo: string, runId: number, action: PipelineRunAction) {
  return Promise.resolve().then(() => desktopClient.controlPipelineRun(runId, { repository: repo, action })).catch(() => ({ ok: false as const, error: "github_unavailable" }));
}

type Load<T> = { kind: "loading" } | { kind: "error"; error: string } | { kind: "ready"; data: T };

export function PipelineRunMap({ onConnectGithub }: { onConnectGithub?: () => void } = {}) {
  const [list, setList] = useState<Load<PipelineRunList>>({ kind: "loading" });
  const [repository, setRepository] = useState<string | null>(null);
  const [runId, setRunId] = useState<number | null>(null);
  const [graph, setGraph] = useState<{ key: string; load: Load<PipelineRunGraph> } | null>(null);
  const [selected, setSelected] = useState<{ key: string; id: string } | null>(null);

  const applyList = useCallback((result: Awaited<ReturnType<typeof fetchRunList>>) => {
    if (!result.ok) { setList({ kind: "error", error: result.error }); return; }
    setList({ kind: "ready", data: result.data });
    setRepository(result.data.repository);
    setRunId(current => current && result.data.runs.some(r => r.id === current) ? current : (result.data.runs.find(r => LIVE.has(r.status)) ?? result.data.runs[0])?.id ?? null);
  }, []);
  const applyGraph = useCallback((key: string, result: Awaited<ReturnType<typeof fetchRunGraph>>) => {
    // A failed background refresh keeps the last good map instead of blanking it.
    setGraph(prev => result.ok ? { key, load: { kind: "ready", data: result.data } } : prev && prev.key === key && prev.load.kind === "ready" ? prev : { key, load: { kind: "error", error: result.error } });
  }, []);
  const reloadList = useCallback((repo: string | null) => { void fetchRunList(repo).then(applyList); }, [applyList]);
  const reloadGraph = useCallback((repo: string, id: number) => { void fetchRunGraph(repo, id).then(r => applyGraph(`${repo}#${id}`, r)); }, [applyGraph]);

  useEffect(() => {
    let alive = true;
    void fetchRunList(null).then(r => { if (alive) applyList(r); });
    return () => { alive = false; };
  }, [applyList]);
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

  return (
    <section className="run-map glass-card" aria-labelledby="run-map-title">
      <header className="run-map-head">
        <div>
          <h2 id="run-map-title">Live pipeline runs</h2>
          <p>Every stage of your CI run, with gated stages decided here.</p>
        </div>
        {list.kind === "ready" && list.data.repositories.length > 0 && (
          <div className="run-map-pickers">
            <select aria-label="Repository" value={repository ?? ""} onChange={e => { setRunId(null); reloadList(e.target.value); }}>
              {list.data.repositories.map(r => <option key={r} value={r}>{r}</option>)}
            </select>
            <select aria-label="Run" value={runId ?? ""} onChange={e => setRunId(Number(e.target.value))}>
              {list.data.runs.map(r => <option key={r.id} value={r.id}>{`${LABEL[r.status]} · ${r.workflowName}${r.runNumber ? ` #${r.runNumber}` : ""} · ${r.title}`}</option>)}
            </select>
            <button type="button" className="btn-secondary" onClick={() => { reloadList(repository); if (repository && runId) reloadGraph(repository, runId); }}>Refresh</button>
          </div>
        )}
      </header>
      {list.kind === "loading" && <p className="run-map-note">Loading runs…</p>}
      {list.kind === "error" && <p role="alert" className="run-map-note">{ERRORS[list.error] ?? "Runs could not be loaded."}</p>}
      {list.kind === "ready" && !list.data.repositories.length && <p className="run-map-note">No GitHub repositories are connected yet. Connect GitHub and your runs appear here.{onConnectGithub && <> <button type="button" className="btn-secondary ml-2" onClick={onConnectGithub}>Connect GitHub</button></>}</p>}
      {list.kind === "ready" && list.data.repositories.length > 0 && !list.data.runs.length && <p className="run-map-note">No workflow runs yet in this repository.</p>}
      {view?.kind === "loading" && <p className="run-map-note">Reading the run from GitHub…</p>}
      {view?.kind === "error" && <p role="alert" className="run-map-note">{ERRORS[view.error] ?? "This run could not be read."}</p>}
      {view?.kind === "ready" && repository && currentKey && <RunView graph={view.data} repository={repository} selected={selectedId} onSelect={id => setSelected(id ? { key: currentKey, id } : null)} onDecided={() => reloadGraph(repository, view.data.run.id)} onRunChanged={() => { reloadList(repository); reloadGraph(repository, view.data.run.id); }} />}
    </section>
  );
}

function RunView({ graph, repository, selected, onSelect, onDecided, onRunChanged }: { graph: PipelineRunGraph; repository: string; selected: string | null; onSelect: (id: string | null) => void; onDecided: () => void; onRunChanged: () => void }) {
  const run = graph.run;
  const [mode, setMode] = useState<"map" | "timeline">("map");
  const titleOf = (id: string) => graph.nodes.find(n => n.id === id)?.title ?? id;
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
      {run.evidence?.length ? <p className="run-map-evidence-row"><span className="sub">Evidence from this run</span><EvidenceChips items={run.evidence} /></p> : null}
      {regressions.length > 0 && (
        <p className="run-map-slower">
          Slower than usual: {regressions.slice(0, 3).map((r, i) => <span key={r.nodeId}>{i ? "; " : ""}<button type="button" className="link" onClick={() => onSelect(r.nodeId)}>{titleOf(r.nodeId)}</button> took {formatRunDuration(r.durationMs)}, usually {formatRunDuration(r.baselineMs)}</span>)}.
        </p>
      )}
      {pending.map(({ gate, stage }) => <GateCard key={`${gate.kind}:${gate.requestId ?? gate.environment}`} gate={gate} stage={stage} runId={run.id} repository={repository} onDecided={onDecided} />)}
      <div className="run-map-split">
      <JobList graph={graph} selected={selected} onSelect={onSelect} />
      <div className="run-map-canvas-wrap">
        <p className="run-map-legend">
          <code>{run.workflowPath?.split("/").pop() ?? run.workflowName}</code>
          {run.event && <span>on: {run.event}</span>}
          {graph.insights.criticalPath.length > 1 && <span><span className="run-map-critical-key" aria-hidden="true" />Critical path</span>}
          {!graph.layoutFromWorkflow && <span>Workflow file unavailable; stages shown in start order.</span>}
          {LIVE.has(run.status) && <span className="live">Live · updates every 5s</span>}
          <span role="group" aria-label="View" className="run-map-toggle">
            {(["map", "timeline"] as const).map(m => <button key={m} type="button" aria-pressed={mode === m} onClick={() => setMode(m)}>{m === "map" ? "Stage map" : "Timeline"}</button>)}
          </span>
        </p>
        {mode === "map" ? <Canvas graph={graph} selected={selected} onSelect={onSelect} /> : <div className="run-map-scroll"><Timeline graph={graph} selected={selected} onSelect={onSelect} /></div>}
      </div>
      </div>
      {node && <NodeDetail node={node} runId={run.id} repository={repository} onClose={() => onSelect(null)} />}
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

function Canvas({ graph, selected, onSelect }: { graph: PipelineRunGraph; selected: string | null; onSelect: (id: string | null) => void }) {
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());
  const [zoom, setZoom] = useState(1);
  const frame = useRef<HTMLDivElement>(null);
  const { pos, width, height } = useMemo(() => placeNodes(graph, expanded), [graph, expanded]);
  const critical = useMemo(() => { const p = graph.insights.criticalPath; return new Set(p.slice(1).map((id, i) => `${p[i]}>${id}`)); }, [graph.insights.criticalPath]);
  const toggle = (id: string) => setExpanded(cur => { const next = new Set(cur); if (next.has(id)) next.delete(id); else next.add(id); return next; });
  const fit = () => { const w = frame.current?.clientWidth ?? width; setZoom(Math.max(0.4, Math.min(1, (w - 8) / width))); };
  const zoomBy = (d: number) => setZoom(z => Math.round(Math.max(0.4, Math.min(1.6, z + d)) * 10) / 10);
  return (
    <div className="run-map-canvas-frame">
      <div ref={frame} className="run-map-scroll">
        <div style={{ width: width * zoom, height: height * zoom }}>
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
            {graph.nodes.map(n => <StageNode key={n.id} node={n} at={pos.get(n.id)!} graph={graph} selected={selected === n.id} expanded={expanded.has(n.id)} onSelect={onSelect} onToggle={() => toggle(n.id)} />)}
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

function StageNode({ node: n, at, graph, selected, expanded, onSelect, onToggle }: { node: PipelineNode; at: Placed; graph: PipelineRunGraph; selected: boolean; expanded: boolean; onSelect: (id: string | null) => void; onToggle: () => void }) {
  const done = n.jobs.filter(j => j.status === "success" || j.status === "skipped" || j.status === "failed" || j.status === "cancelled").length;
  const gate = n.gates.find(g => g.state === "pending") ?? n.gates[n.gates.length - 1];
  const slower = graph.insights.regressions?.find(r => r.nodeId === n.id);
  const pendingGate = gate?.state === "pending";
  const group = n.jobs.length > 1;
  return (
    <div className="run-map-node" data-status={n.status} data-gated={pendingGate ? "true" : undefined} data-selected={selected ? "true" : undefined} style={{ left: at.x, top: at.y, width: NODE_W, height: at.h }}>
      {gate ? <span className="run-map-tab" data-gate={gate.state}>{gate.kind === "v19_approval" ? "V19 approval" : "Environment"} · {gate.environment}{GATE_WORD[gate.state] ? ` · ${GATE_WORD[gate.state]}` : ""}</span>
        : group ? <span className="run-map-tab">Matrix: {n.title}</span> : null}
      <button type="button" className="head" aria-pressed={selected} style={{ height: NODE_H }} onClick={() => onSelect(selected ? null : n.id)}
        aria-label={`${n.title}: ${LABEL[n.status]}${n.durationMs ? `, ${formatRunDuration(n.durationMs)}` : ""}${slower ? `, ${formatRunDuration(slower.deltaMs)} slower than usual` : ""}${pendingGate ? ", waiting for approval" : ""}`}>
        <span className="row"><Icon status={n.status} /><span className="title" title={n.title}>{group ? `${done}/${n.jobs.length} jobs completed` : n.title}</span><span className={`time${slower ? " slower" : ""}`} title={n.baselineMs ? `Usually ${formatRunDuration(n.baselineMs)}` : undefined}>{formatRunDuration(n.durationMs)}</span></span>
        <span className={`meta${n.failedStep ? " failed" : slower ? " slower" : ""}${group ? " grouped" : ""}`}>
          {n.failedStep ? `Failed at: ${n.failedStep}`
            : slower ? `+${formatRunDuration(slower.deltaMs)} vs usual ${formatRunDuration(slower.baselineMs)}`
            : group ? n.title
            : n.environment ? `Environment · ${n.environment}` : LABEL[n.status]}
        </span>
      </button>
      {group && <button type="button" className="run-map-expand" aria-expanded={expanded} onClick={onToggle}>{expanded ? "Hide jobs" : "Show all jobs"}</button>}
      {n.evidence?.length ? <div className="run-map-node-evidence" style={{ height: EVIDENCE_H }}><EvidenceChips items={n.evidence} /></div> : null}
      {expanded && <ul className="run-map-node-jobs">{n.jobs.map(j => <li key={j.id} style={{ height: JOB_ROW_H }}><Icon status={j.status} /><span className="title">{j.name}</span><span className="time">{formatRunDuration(j.durationMs)}</span></li>)}</ul>}
    </div>
  );
}

/** Every job of the run, like a table of contents: picks its stage on the map. */
function JobList({ graph, selected, onSelect }: { graph: PipelineRunGraph; selected: string | null; onSelect: (id: string | null) => void }) {
  const rows = graph.nodes.flatMap(n => (n.jobs.length ? n.jobs.map(j => ({ node: n, key: `j${j.id}`, name: j.name, status: j.status })) : [{ node: n, key: `n${n.id}`, name: n.title, status: n.status }]));
  return (
    <nav aria-label="All jobs" className="run-map-jobs">
      <p className="sub">All jobs</p>
      <ul>{rows.map(r => <li key={r.key}><button type="button" aria-current={selected === r.node.id ? "true" : undefined} onClick={() => onSelect(selected === r.node.id ? null : r.node.id)}><Icon status={r.status} /><span className="title">{r.name}</span></button></li>)}</ul>
    </nav>
  );
}

function NodeDetail({ node, runId, repository, onClose }: { node: PipelineNode; runId: number; repository: string; onClose: () => void }) {
  return (
    <section className="run-map-detail" aria-label={`${node.title} jobs`}>
      <header><Icon status={node.status} /><h3>{node.title}</h3><span className="sub">{LABEL[node.status]}</span><button type="button" className="btn-secondary" onClick={onClose}>Close</button></header>
      <p className="sub">
        {node.durationMs !== null ? `Took ${formatRunDuration(node.durationMs)}` : "Not started"}
        {node.baselineMs != null ? ` · usually ${formatRunDuration(node.baselineMs)}` : ""}
        {node.queuedMs ? ` · waited ${formatRunDuration(node.queuedMs)} for a runner` : ""}
        {node.environment ? ` · environment ${node.environment}` : ""}
      </p>
      <ul>
        {node.jobs.length === 0 && <li className="sub">GitHub has not started this stage yet.</li>}
        {node.jobs.map(j => <JobRow key={j.id} job={j} runId={runId} repository={repository} />)}
      </ul>
      {node.gates.filter(g => g.state !== "pending").map(g => <p key={`${g.kind}:${g.requestId ?? g.environment}`} className="sub">{g.kind === "v19_approval" ? "V19 approval" : "GitHub environment"} for {g.environment}: {g.state}{g.note ? ` · “${g.note}”` : ""}</p>)}
    </section>
  );
}

function JobRow({ job, runId, repository }: { job: PipelineJob; runId: number; repository: string }) {
  const [log, setLog] = useState<Load<PipelineJobLog> | null>(null);
  const canRead = job.status === "failed" || job.status === "success" || job.status === "cancelled";
  const toggle = () => {
    if (log) { setLog(null); return; }
    setLog({ kind: "loading" });
    void fetchJobLog(repository, runId, job.id).then(r => setLog(r.ok ? { kind: "ready", data: r.data } : { kind: "error", error: r.error }));
  };
  return (
    <li className="run-map-job">
      <div className="row">
        <Icon status={job.status} />
        <span className="title">{job.name}{job.failedStep ? <em> Failed at: {job.failedStep}</em> : null}</span>
        {job.queuedMs != null && job.queuedMs >= 30_000 && <span className="sub" title="Time waiting for a runner">queued {formatRunDuration(job.queuedMs)}</span>}
        <span className="time">{formatRunDuration(job.durationMs)}</span>
        {canRead && <button type="button" className="link" aria-expanded={log !== null} onClick={toggle}>{log ? "Hide log" : job.status === "failed" ? "Why it failed" : "Log"}</button>}
        {job.url && <ExternalLink href={job.url}>GitHub</ExternalLink>}
      </div>
      {log?.kind === "loading" && <p className="sub run-map-log-note">Reading the log from GitHub…</p>}
      {log?.kind === "error" && <p role="alert" className="sub run-map-log-note">{ERRORS[log.error] ?? "The log could not be read."}</p>}
      {log?.kind === "ready" && (
        <div className="run-map-log">
          {log.data.errors.length > 0 && <ul aria-label="Errors" className="run-map-log-errors">{log.data.errors.map((e, i) => <li key={i}>{e}</li>)}</ul>}
          <pre aria-label={`Last lines of ${log.data.jobName}`}>{log.data.truncated ? "…\n" : ""}{log.data.lines.join("\n") || "The log is empty."}</pre>
        </div>
      )}
    </li>
  );
}

function RunActions({ actions, runId, repository, onDone }: { actions: PipelineRunAction[]; runId: number; repository: string; onDone: () => void }) {
  const [armed, setArmed] = useState<PipelineRunAction | null>(null);
  const [busy, setBusy] = useState<PipelineRunAction | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const run = async (action: PipelineRunAction) => {
    // Two clicks: the first arms the button, the second sends. No dialogs.
    if (armed !== action) { setArmed(action); setMessage(null); return; }
    setArmed(null); setBusy(action);
    const result = await sendRunAction(repository, runId, action);
    setBusy(null);
    setMessage(result.ok ? ACTION_LABEL[action].done : ERRORS[result.error] ?? "GitHub did not accept the request.");
    if (result.ok || result.error === "run_already_finished" || result.error === "run_still_running") onDone();
  };
  return (
    <div className="run-map-actions">
      {actions.map(a => (
        <button key={a} type="button" className={armed === a ? `btn-secondary armed${a === "cancel" ? " danger" : ""}` : "btn-secondary"} disabled={busy !== null} onClick={() => void run(a)} onBlur={() => setArmed(cur => cur === a ? null : cur)}>
          {busy === a ? ACTION_LABEL[a].busy : armed === a ? ACTION_LABEL[a].confirm : ACTION_LABEL[a].idle}
        </button>
      ))}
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
    if (!result.ok) { setMessage({ text: ERRORS[result.error] ?? "The decision was not recorded.", link: result.error === "v19_not_protection_rule" ? `https://github.com/${repository}/settings/environments` : undefined }); return; }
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
