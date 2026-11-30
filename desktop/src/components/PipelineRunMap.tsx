import { useCallback, useEffect, useMemo, useState } from "react";
import { ExternalLink } from "./Primitives";
import { desktopClient, type PipelineGate, type PipelineNode, type PipelineNodeStatus, type PipelineRunGraph, type PipelineRunList } from "../lib/desktopClient";
import "./PipelineRunMap.css";

/**
 * Live pipeline run map. The build runs on GitHub Actions; the desktop app shows every
 * stage, job, duration and artifact of the run and lets owners and admins decide gated
 * stages without opening GitHub. The server lays out the map; this only renders it.
 */

const COL_W = 268;
const NODE_W = 228;
const ROW_H = 88;
const NODE_H = 64;
const PAD = 16;
const POLL_MS = 5000;

const LABEL: Record<PipelineNodeStatus, string> = { pending: "Not started", queued: "Queued", running: "Running", waiting: "Waiting for approval", success: "Succeeded", failed: "Failed", cancelled: "Cancelled", skipped: "Skipped" };
const LIVE = new Set<PipelineNodeStatus>(["pending", "queued", "running", "waiting"]);
const ERRORS: Record<string, string> = {
  github_not_connected: "Connect the V19 GitHub App to this workspace to see runs.",
  github_token_unavailable: "GitHub did not issue a token for this repository. Check the V19 App still has access to it.",
  github_unavailable: "GitHub did not answer. Try Refresh.",
  repository_not_in_workspace: "That repository is not connected to this workspace.",
  run_not_found: "GitHub has no such run for this repository.",
  desktop_session_required: "Only workspace owners and admins can approve or reject stages.",
  note_required: "Say why you are rejecting, so whoever started the run knows what to fix.",
  self_approval_forbidden: "You created the key this pipeline uses, so another owner or admin must decide.",
  self_approval_team_recently_changed: "The team changed in the last 24 hours, so another owner or admin must decide.",
  second_approver_must_differ: "This stage needs two different approvers. Someone else must give the second approval.",
  not_pending: "This gate was already decided. The map has been refreshed.",
  expired: "This approval request expired. The run will need to ask again.",
  v19_not_protection_rule: "GitHub only accepts V19's answer once the V19 App is a deployment protection rule on this environment.",
};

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

type Load<T> = { kind: "loading" } | { kind: "error"; error: string } | { kind: "ready"; data: T };

export function PipelineRunMap() {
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
      {list.kind === "ready" && !list.data.repositories.length && <p className="run-map-note">No GitHub repositories are connected yet. Connect the V19 GitHub App and your runs appear here.</p>}
      {list.kind === "ready" && list.data.repositories.length > 0 && !list.data.runs.length && <p className="run-map-note">No workflow runs yet in this repository.</p>}
      {view?.kind === "loading" && <p className="run-map-note">Reading the run from GitHub…</p>}
      {view?.kind === "error" && <p role="alert" className="run-map-note">{ERRORS[view.error] ?? "This run could not be read."}</p>}
      {view?.kind === "ready" && repository && currentKey && <RunView graph={view.data} repository={repository} selected={selectedId} onSelect={id => setSelected(id ? { key: currentKey, id } : null)} onDecided={() => reloadGraph(repository, view.data.run.id)} />}
    </section>
  );
}

function RunView({ graph, repository, selected, onSelect, onDecided }: { graph: PipelineRunGraph; repository: string; selected: string | null; onSelect: (id: string | null) => void; onDecided: () => void }) {
  const run = graph.run;
  const pending = [...graph.nodes.flatMap(n => n.gates.map(gate => ({ gate, stage: n.title as string | null }))), ...graph.runGates.map(gate => ({ gate, stage: null }))].filter(x => x.gate.state === "pending");
  const node = graph.nodes.find(n => n.id === selected) ?? null;
  return (
    <div className="run-map-body">
      <dl className="run-map-stats">
        <div><dt>Run</dt><dd><Icon status={run.status} />{run.workflowName}{run.runNumber ? ` #${run.runNumber}` : ""}</dd><dd className="sub">{[run.actor, run.branch, run.commit?.slice(0, 7)].filter(Boolean).join(" · ")}</dd></div>
        <div><dt>Status</dt><dd>{LABEL[run.status]}</dd>{run.attempt && run.attempt > 1 ? <dd className="sub">Attempt {run.attempt}</dd> : null}</div>
        <div><dt>Total duration</dt><dd>{formatRunDuration(run.durationMs)}</dd><dd className="sub">{graph.insights.criticalPathMs ? `Critical path ${formatRunDuration(graph.insights.criticalPathMs)}` : "–"}</dd></div>
        <div><dt>Waiting on people</dt><dd>{formatRunDuration(graph.insights.approvalWaitMs || null)}</dd><dd className="sub">{graph.insights.pendingGates ? `${graph.insights.pendingGates} open` : "No open gates"}</dd></div>
        <div><dt>Artifacts</dt><dd>{run.artifacts ?? "–"}</dd>{run.url ? <dd className="sub"><ExternalLink href={run.url}>Open on GitHub</ExternalLink></dd> : null}</div>
      </dl>
      {pending.map(({ gate, stage }) => <GateCard key={`${gate.kind}:${gate.requestId ?? gate.environment}`} gate={gate} stage={stage} runId={run.id} repository={repository} onDecided={onDecided} />)}
      <div className="run-map-canvas-wrap">
        <p className="run-map-legend">
          <code>{run.workflowPath ?? run.workflowName}</code>
          {graph.insights.criticalPath.length > 1 && <span><span className="run-map-critical-key" aria-hidden="true" />Critical path</span>}
          {!graph.layoutFromWorkflow && <span>Workflow file unavailable; stages shown in start order.</span>}
          {LIVE.has(run.status) && <span className="live">Live · updates every 5s</span>}
        </p>
        <Canvas graph={graph} selected={selected} onSelect={onSelect} />
      </div>
      {node && <NodeDetail node={node} onClose={() => onSelect(null)} />}
    </div>
  );
}

function Canvas({ graph, selected, onSelect }: { graph: PipelineRunGraph; selected: string | null; onSelect: (id: string | null) => void }) {
  const cols = Math.max(1, ...graph.nodes.map(n => n.column + 1));
  const rows = Math.max(1, ...graph.nodes.map(n => n.row + 1));
  const width = PAD * 2 + (cols - 1) * COL_W + NODE_W;
  const height = PAD * 2 + (rows - 1) * ROW_H + NODE_H;
  const pos = useMemo(() => new Map(graph.nodes.map(n => [n.id, { x: PAD + n.column * COL_W, y: PAD + n.row * ROW_H }])), [graph.nodes]);
  const critical = useMemo(() => { const p = graph.insights.criticalPath; return new Set(p.slice(1).map((id, i) => `${p[i]}>${id}`)); }, [graph.insights.criticalPath]);
  return (
    <div className="run-map-canvas" style={{ width, height }}>
      <svg aria-hidden="true" width={width} height={height}>
        {graph.edges.map(e => {
          const a = pos.get(e.from), b = pos.get(e.to);
          if (!a || !b) return null;
          const x1 = a.x + NODE_W, y1 = a.y + NODE_H / 2, x2 = b.x, y2 = b.y + NODE_H / 2, mid = (x1 + x2) / 2;
          return <path key={`${e.from}>${e.to}`} data-critical={critical.has(`${e.from}>${e.to}`) ? "true" : undefined} d={`M${x1} ${y1} C${mid} ${y1} ${mid} ${y2} ${x2} ${y2}`} />;
        })}
      </svg>
      {graph.nodes.map(n => {
        const p = pos.get(n.id)!;
        const gate = n.gates.find(g => g.state === "pending");
        const done = n.jobs.filter(j => j.status === "success" || j.status === "skipped").length;
        return (
          <button key={n.id} type="button" className="run-map-node" data-status={n.status} data-gated={gate ? "true" : undefined} aria-pressed={selected === n.id}
            aria-label={`${n.title}: ${LABEL[n.status]}${n.durationMs ? `, ${formatRunDuration(n.durationMs)}` : ""}${gate ? ", waiting for approval" : ""}`}
            style={{ left: p.x, top: p.y, width: NODE_W, height: NODE_H }} onClick={() => onSelect(selected === n.id ? null : n.id)}>
            <span className="row"><Icon status={n.status} /><span className="title" title={n.title}>{n.title}</span><span className="time">{formatRunDuration(n.durationMs)}</span></span>
            <span className={`meta${gate ? " gate" : n.failedStep ? " failed" : ""}`}>
              {gate ? (gate.kind === "v19_approval" ? `V19 approval · ${gate.environment}` : `Environment · ${gate.environment}`)
                : n.failedStep ? `Failed at: ${n.failedStep}`
                : n.matrix ? `${n.jobs.length} jobs · ${done} done`
                : n.environment ? `Environment · ${n.environment}` : LABEL[n.status]}
            </span>
          </button>
        );
      })}
    </div>
  );
}

function NodeDetail({ node, onClose }: { node: PipelineNode; onClose: () => void }) {
  return (
    <section className="run-map-detail" aria-label={`${node.title} jobs`}>
      <header><Icon status={node.status} /><h3>{node.title}</h3><span className="sub">{LABEL[node.status]}</span><button type="button" className="btn-secondary" onClick={onClose}>Close</button></header>
      <ul>
        {node.jobs.length === 0 && <li className="sub">GitHub has not started this stage yet.</li>}
        {node.jobs.map(j => (
          <li key={j.id}><Icon status={j.status} /><span className="title">{j.name}{j.failedStep ? <em> Failed at: {j.failedStep}</em> : null}</span><span className="time">{formatRunDuration(j.durationMs)}</span>{j.url && <ExternalLink href={j.url}>Logs</ExternalLink>}</li>
        ))}
      </ul>
      {node.gates.filter(g => g.state !== "pending").map(g => <p key={`${g.kind}:${g.requestId ?? g.environment}`} className="sub">{g.kind === "v19_approval" ? "V19 approval" : "GitHub environment"} for {g.environment}: {g.state}{g.note ? ` · “${g.note}”` : ""}</p>)}
    </section>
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
