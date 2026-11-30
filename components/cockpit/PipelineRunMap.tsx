"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { StatusDot } from "./StatusDot";
import type { StatusTone } from "@/lib/cockpit/statusTone";
import type { RunGate, RunGraph, RunListItem, RunNode, RunNodeStatus } from "@/lib/pipelineRuns/runGraph";

/**
 * Live pipeline run map for the cockpit. Builds keep running in GitHub Actions; this
 * reads the run through the workspace's V19 GitHub App and lets owners and admins decide
 * gated stages here instead of on GitHub's page.
 */

const COL_W = 276;
const NODE_W = 236;
const ROW_H = 92;
const NODE_H = 68;
const PAD = 20;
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
};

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
type RunList = { repositories: string[]; repository: string | null; runs: RunListItem[] };
type Fetched<T> = { ok: true; data: T } | { ok: false; error: string };
const listUrl = (repo: string | null) => `/api/control/pipeline-runs${repo ? `?repository=${encodeURIComponent(repo)}` : ""}`;
const graphUrl = (repo: string, id: number) => `/api/control/pipeline-runs/${id}?repository=${encodeURIComponent(repo)}`;
async function fetchJson<T>(url: string): Promise<Fetched<T>> {
  try {
    const res = await fetch(url, { cache: "no-store" });
    const body = await res.json();
    return body?.ok ? { ok: true, data: body.data as T } : { ok: false, error: typeof body?.error === "string" ? body.error : "github_unavailable" };
  } catch { return { ok: false, error: "github_unavailable" }; }
}

export function PipelineRunMap({ canDecide }: { canDecide: boolean }) {
  const [list, setList] = useState<Load<RunList>>({ kind: "loading" });
  const [repository, setRepository] = useState<string | null>(null);
  const [runId, setRunId] = useState<number | null>(null);
  const [graph, setGraph] = useState<{ key: string; load: Load<RunGraph> } | null>(null);
  const [selected, setSelected] = useState<{ key: string; id: string } | null>(null);

  const applyList = useCallback((result: Fetched<RunList>) => {
    if (!result.ok) { setList({ kind: "error", error: result.error }); return; }
    setList({ kind: "ready", data: result.data });
    setRepository(result.data.repository);
    setRunId((current) => current && result.data.runs.some((r) => r.id === current) ? current : (result.data.runs.find((r) => LIVE.has(r.status)) ?? result.data.runs[0])?.id ?? null);
  }, []);
  const applyGraph = useCallback((key: string, result: Fetched<RunGraph>) => {
    // A failed background refresh keeps the last good map instead of blanking it.
    setGraph((prev) => result.ok ? { key, load: { kind: "ready", data: result.data } } : prev && prev.key === key && prev.load.kind === "ready" ? prev : { key, load: { kind: "error", error: result.error } });
  }, []);
  const reloadList = useCallback((repo: string | null) => { void fetchJson<RunList>(listUrl(repo)).then(applyList); }, [applyList]);
  const reloadGraph = useCallback((repo: string, id: number) => { void fetchJson<RunGraph>(graphUrl(repo, id)).then((r) => applyGraph(`${repo}#${id}`, r)); }, [applyGraph]);

  useEffect(() => {
    let alive = true;
    void fetchJson<RunList>(listUrl(null)).then((r) => { if (alive) applyList(r); });
    return () => { alive = false; };
  }, [applyList]);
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

  if (list.kind === "loading") return <p className="mt-6 text-sm text-zinc-500">Loading runs…</p>;
  if (list.kind === "error") return <p role="alert" className="mt-6 rounded-lg border border-white/10 p-4 text-sm text-zinc-300">{ERRORS[list.error] ?? "Runs could not be loaded."}</p>;
  if (!list.data.repositories.length) return <p className="mt-6 rounded-lg border border-white/10 p-4 text-sm text-zinc-300">No GitHub repositories are connected yet. Connect the V19 GitHub App in <Link className="underline" href="/control/integrations">Integrations</Link> and your runs appear here.</p>;

  return (
    <div className="mt-6 space-y-4">
      <div className="flex flex-wrap items-end gap-3">
        <label className="grid gap-1 text-[11px] text-zinc-500">Repository
          <select className="min-h-9 rounded-md border border-white/10 bg-[#111] px-2 text-sm text-zinc-100" value={repository ?? ""} onChange={(e) => { setRunId(null); reloadList(e.target.value); }}>
            {list.data.repositories.map((r) => <option key={r} value={r}>{r}</option>)}
          </select>
        </label>
        <label className="grid min-w-[18rem] flex-1 gap-1 text-[11px] text-zinc-500">Run
          <select className="min-h-9 rounded-md border border-white/10 bg-[#111] px-2 text-sm text-zinc-100" value={runId ?? ""} onChange={(e) => setRunId(Number(e.target.value))}>
            {list.data.runs.map((r) => <option key={r.id} value={r.id}>{`${LABEL[r.status]} · ${r.workflowName}${r.runNumber ? ` #${r.runNumber}` : ""} · ${r.title} · ${ago(r.createdAt)}`}</option>)}
          </select>
        </label>
        <button type="button" className="min-h-9 rounded-md border border-white/10 px-3 text-sm text-zinc-200 hover:bg-white/5" onClick={() => { reloadList(repository); if (repository && runId) reloadGraph(repository, runId); }}>Refresh</button>
      </div>
      {!list.data.runs.length && <p className="text-sm text-zinc-400">No workflow runs yet in this repository.</p>}
      {view?.kind === "loading" && <p className="text-sm text-zinc-500">Reading the run from GitHub…</p>}
      {view?.kind === "error" && <p role="alert" className="rounded-lg border border-white/10 p-4 text-sm text-zinc-300">{ERRORS[view.error] ?? "This run could not be read."}</p>}
      {view?.kind === "ready" && repository && currentKey && <RunView graph={view.data} repository={repository} canDecide={canDecide} selected={selectedId} onSelect={(id) => setSelected(id ? { key: currentKey, id } : null)} onDecided={() => reloadGraph(repository, view.data.run.id)} />}
    </div>
  );
}

function RunView({ graph, repository, canDecide, selected, onSelect, onDecided }: { graph: RunGraph; repository: string; canDecide: boolean; selected: string | null; onSelect: (id: string | null) => void; onDecided: () => void }) {
  const run = graph.run;
  const pending = [...graph.nodes.flatMap((n) => n.gates.map((g) => ({ gate: g, node: n as RunNode | null }))), ...graph.runGates.map((g) => ({ gate: g, node: null }))].filter((x) => x.gate.state === "pending");
  const node = graph.nodes.find((n) => n.id === selected) ?? null;
  return (
    <section aria-label="Pipeline run" className="space-y-4">
      <div className="grid gap-px overflow-hidden rounded-xl border border-white/10 bg-white/10 sm:grid-cols-2 lg:grid-cols-5">
        <Stat label="Run" value={<span className="flex items-center gap-2"><StatusIcon status={run.status} />{run.workflowName}{run.runNumber ? ` #${run.runNumber}` : ""}</span>} sub={`${run.event ?? ""}${run.actor ? ` by ${run.actor}` : ""}${run.branch ? ` · ${run.branch}` : ""}${run.commit ? ` · ${run.commit.slice(0, 7)}` : ""}`} />
        <Stat label="Status" value={LABEL[run.status]} sub={run.attempt && run.attempt > 1 ? `Attempt ${run.attempt}` : ago(run.createdAt)} />
        <Stat label="Total duration" value={formatDuration(run.durationMs)} sub={graph.insights.criticalPathMs ? `Critical path ${formatDuration(graph.insights.criticalPathMs)}` : "–"} />
        <Stat label="Waiting on people" value={formatDuration(graph.insights.approvalWaitMs || null)} sub={graph.insights.pendingGates ? `${graph.insights.pendingGates} gate${graph.insights.pendingGates === 1 ? "" : "s"} open` : "No open gates"} />
        <Stat label="Artifacts" value={run.artifacts ?? "–"} sub={run.url ? <a className="underline decoration-white/20 hover:decoration-white" href={run.url} target="_blank" rel="noreferrer">Open on GitHub</a> : ""} />
      </div>

      {pending.map(({ gate, node: n }) => <GateCard key={`${gate.kind}:${gate.requestId ?? gate.environment}`} gate={gate} stage={n?.title ?? null} runId={run.id} repository={repository} canDecide={canDecide} onDecided={onDecided} />)}

      <div className="relative overflow-x-auto rounded-xl border border-white/10 bg-[#0b0b0b]">
        <p className="flex flex-wrap items-center gap-x-4 gap-y-1 border-b border-white/8 px-4 py-2.5 text-[11px] text-zinc-500">
          <span className="font-mono text-zinc-300">{run.workflowPath ?? run.workflowName}</span>
          {graph.insights.criticalPath.length > 1 && <span><span aria-hidden className="mr-1.5 inline-block h-0.5 w-4 translate-y-[-2px] bg-sky-400" />Critical path</span>}
          {!graph.layoutFromWorkflow && <span>Workflow file unavailable; stages shown in start order.</span>}
          {LIVE.has(run.status) && <span className="ml-auto text-sky-300">Live · updates every 5s</span>}
        </p>
        <Canvas graph={graph} selected={selected} onSelect={onSelect} />
      </div>

      {node && <NodeDetail node={node} onClose={() => onSelect(null)} />}
    </section>
  );
}

function Stat({ label, value, sub }: { label: string; value: React.ReactNode; sub?: React.ReactNode }) {
  return <div className="min-w-0 bg-[#0e0e0e] px-4 py-3"><p className="text-[11px] text-zinc-500">{label}</p><p className="mt-1 truncate text-[15px] font-medium text-zinc-100">{value}</p>{sub ? <p className="mt-0.5 truncate text-[11px] text-zinc-500">{sub}</p> : null}</div>;
}

function Canvas({ graph, selected, onSelect }: { graph: RunGraph; selected: string | null; onSelect: (id: string | null) => void }) {
  const cols = Math.max(1, ...graph.nodes.map((n) => n.column + 1));
  const rows = Math.max(1, ...graph.nodes.map((n) => n.row + 1));
  const width = PAD * 2 + (cols - 1) * COL_W + NODE_W;
  const height = PAD * 2 + (rows - 1) * ROW_H + NODE_H;
  const pos = useMemo(() => new Map(graph.nodes.map((n) => [n.id, { x: PAD + n.column * COL_W, y: PAD + n.row * ROW_H }])), [graph.nodes]);
  const critical = useMemo(() => {
    const path = graph.insights.criticalPath;
    return new Set(path.slice(1).map((id, i) => `${path[i]}>${id}`));
  }, [graph.insights.criticalPath]);
  return (
    <div className="relative" style={{ width, height }}>
      <svg aria-hidden className="absolute inset-0" width={width} height={height}>
        {graph.edges.map((e) => {
          const a = pos.get(e.from); const b = pos.get(e.to);
          if (!a || !b) return null;
          const x1 = a.x + NODE_W, y1 = a.y + NODE_H / 2, x2 = b.x, y2 = b.y + NODE_H / 2, mid = (x1 + x2) / 2;
          const hot = critical.has(`${e.from}>${e.to}`);
          return <path key={`${e.from}>${e.to}`} d={`M${x1} ${y1} C${mid} ${y1} ${mid} ${y2} ${x2} ${y2}`} fill="none" stroke={hot ? "#38bdf8" : "rgba(255,255,255,.16)"} strokeWidth={hot ? 1.75 : 1.25} />;
        })}
      </svg>
      {graph.nodes.map((n) => {
        const p = pos.get(n.id)!;
        const done = n.jobs.filter((j) => j.status === "success" || j.status === "skipped").length;
        const gate = n.gates.find((g) => g.state === "pending");
        return (
          <button key={n.id} type="button" onClick={() => onSelect(selected === n.id ? null : n.id)} aria-pressed={selected === n.id}
            aria-label={`${n.title}: ${LABEL[n.status]}${n.durationMs ? `, ${formatDuration(n.durationMs)}` : ""}${gate ? ", waiting for approval" : ""}`}
            className={`absolute flex flex-col justify-center rounded-lg border bg-[#141414] px-3 text-left transition hover:border-white/30 focus-visible:outline focus-visible:outline-2 focus-visible:outline-sky-400 ${selected === n.id ? "border-white/40" : gate ? "border-amber-300/50" : n.status === "failed" ? "border-rose-400/40" : "border-white/10"} ${n.status === "skipped" || n.status === "pending" ? "opacity-70" : ""}`}
            style={{ left: p.x, top: p.y, width: NODE_W, height: NODE_H }}>
            <span className="flex w-full items-center gap-2">
              <StatusIcon status={n.status} />
              <span className="min-w-0 flex-1 truncate text-[13px] text-zinc-100" title={n.title}>{n.title}</span>
              <span className="shrink-0 font-mono text-[11px] text-zinc-500">{formatDuration(n.durationMs)}</span>
            </span>
            <span className="mt-1 truncate pl-6 text-[11px] text-zinc-500">
              {gate ? <span className="text-amber-200">{gate.kind === "v19_approval" ? `V19 approval · ${gate.environment}` : `Environment · ${gate.environment}`}</span>
                : n.failedStep ? <span className="text-rose-200">Failed at: {n.failedStep}</span>
                : n.matrix ? `${n.jobs.length} jobs · ${done} done`
                : n.environment ? `Environment · ${n.environment}` : LABEL[n.status]}
            </span>
          </button>
        );
      })}
    </div>
  );
}

function NodeDetail({ node, onClose }: { node: RunNode; onClose: () => void }) {
  const ref = useRef<HTMLElement>(null);
  useEffect(() => { ref.current?.focus(); }, [node.id]);
  return (
    <section ref={ref} tabIndex={-1} aria-label={`${node.title} jobs`} className="rounded-xl border border-white/10 bg-[#0e0e0e] p-4 outline-none">
      <div className="flex items-center gap-2"><StatusIcon status={node.status} /><h2 className="text-sm font-medium text-zinc-100">{node.title}</h2><StatusDot tone={TONE[node.status]} label={LABEL[node.status]} /><button type="button" onClick={onClose} className="ml-auto rounded-sm px-2 text-xs text-zinc-400 hover:text-white">Close</button></div>
      <ul className="mt-3 divide-y divide-white/5">
        {node.jobs.length === 0 && <li className="py-2 text-xs text-zinc-500">GitHub has not started this stage yet.</li>}
        {node.jobs.map((j) => (
          <li key={j.id} className="flex items-center gap-2 py-2 text-[13px]">
            <StatusIcon status={j.status} />
            <span className="min-w-0 flex-1 truncate text-zinc-200">{j.name}{j.failedStep ? <span className="ml-2 text-[11px] text-rose-200">Failed at: {j.failedStep}</span> : null}</span>
            <span className="font-mono text-[11px] text-zinc-500">{formatDuration(j.durationMs)}</span>
            {j.url && <a className="text-[11px] text-zinc-400 underline decoration-white/20 hover:text-white" href={j.url} target="_blank" rel="noreferrer">Logs</a>}
          </li>
        ))}
      </ul>
      {node.gates.filter((g) => g.state !== "pending").map((g) => <p key={`${g.kind}:${g.requestId ?? g.environment}`} className="mt-2 text-[11px] text-zinc-400">{g.kind === "v19_approval" ? "V19 approval" : "GitHub environment"} for {g.environment}: {g.state}{g.decidedAt ? ` ${ago(g.decidedAt)}` : ""}{g.note ? ` · “${g.note}”` : ""}</p>)}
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
      if (!body.ok) { setMessage({ text: ERRORS[body.error] ?? "The decision was not recorded.", link: body.settingsUrl }); return; }
      setMessage({ text: body.data.state === "first_approval_recorded" ? "First approval recorded. A second owner or admin must approve." : decision === "approve" ? "Approved. The run continues." : "Rejected. The run stops at this stage." });
      onDecided();
    } catch { setMessage({ text: "The decision was not recorded. Try again." }); }
    finally { setBusy(null); }
  };
  return (
    <div role="region" aria-label={`Approval for ${gate.environment}`} className="rounded-xl border border-amber-300/30 bg-amber-300/[0.04] p-4">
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
            <button type="button" disabled={busy !== null} onClick={() => void decide("reject")} className="min-h-9 rounded-md border border-white/15 px-3 text-sm text-zinc-200 hover:bg-white/5 disabled:opacity-50">{busy === "reject" ? "Rejecting…" : "Reject"}</button>
            <button type="button" disabled={busy !== null} onClick={() => void decide("approve")} className="min-h-9 rounded-md bg-white px-3 text-sm font-medium text-black hover:bg-zinc-200 disabled:opacity-50">{busy === "approve" ? "Approving…" : "Approve"}</button>
          </div>
        ) : <p className="text-[12px] text-zinc-500">An owner or admin decides this stage.</p>}
      </div>
      {message && <p role="status" className="mt-2 text-[12px] text-zinc-300">{message.text}{message.link ? <> <a className="underline" href={message.link} target="_blank" rel="noreferrer">Open environment settings</a></> : null}</p>}
    </div>
  );
}
