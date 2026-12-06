/**
 * V19 Batch — "Run on V19" (docs/product/v19-batch.md), shared by the desktop app (Batches → Run on V19) and the
 * web cockpit (Batches → Run on V19). The host passes how to read and act; every rule is checked on the server.
 * A flow only runs the version someone else approved; this panel proposes changes, never applies them.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { BATCH_ERROR_TEXT } from "../../lib/batch/batchErrorText";

type Result<T> = { ok: true; data: T } | { ok: false; error: string; message?: string | null };
export interface V19BatchApi {
  surface: "desktop" | "cockpit";
  read: <T>(query: string) => Promise<Result<T>>;
  act: <T>(body: Record<string, unknown>) => Promise<Result<T>>;
  openHosting?: () => void;
}

interface Task { name: string; command: string; dependsOn: string[]; retries: number; retryDelaySeconds: number; timeoutMinutes: number }
interface Definition { name: string; serverId: string; environmentId: string | null; schedule: string | null; image: string; slaMinutes: number | null; maxActiveRuns: number; env: Record<string, string>; tasks: Task[] }
interface RunRow { id: string; status: string; trigger: string; logicalDate: string; slaMissed: boolean; startedAt: string | null; finishedAt: string | null; version?: number; evidenceDigest?: string | null }
interface ChangeRow { id: string; flowId: string; flowName?: string; baseVersion: number; summary: Array<{ kind: string; detail: string }>; reason: string; requestedByUserId: string; createdAt: string; definitionDigest: string; mine?: boolean; status?: string; selfApproved?: boolean; decidedAt?: string | null; definition?: Definition }
interface FlowRow { id: string; name: string; status: string; version: number; schedule: string | null; taskCount: number; slaMinutes: number | null; nextRunAt: string | null; definition: Definition | null; recentRuns: RunRow[]; pendingChangeId: string | null; serverId: string | null }
interface Overview { canAdminister: boolean; canOperate: boolean; userId: string; servers: Array<{ id: string; name: string; online: boolean }>; environments: Array<{ id: string; name: string; tier: string }>; flows: FlowRow[]; pendingChanges: ChangeRow[] }
interface Attempt { attempt: number; status: string; exitCode: number | null; reason: string | null; startedAt: string | null; finishedAt: string | null }
interface TaskRun { id: string; taskName: string; status: string; attempt: number; exitCode: number | null; logTail: string | null; attempts: Attempt[]; notBefore: string | null }
interface RunDetail { run: RunRow & { definitionDigest?: string }; tasks: TaskRun[] }
interface FlowDetail { flow: { id: string; definitionDigest: string | null }; runs: RunRow[]; changes: ChangeRow[] }

const btn = "inline-flex min-h-8 items-center justify-center gap-1.5 rounded-md px-3 text-[13px] font-medium transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-zinc-300 disabled:cursor-not-allowed disabled:opacity-40";
const primary = `${btn} bg-zinc-100 text-zinc-950 hover:bg-white`;
const secondary = `${btn} border border-white/12 text-zinc-200 hover:bg-white/5`;
const card = "rounded-xl border border-white/8 bg-white/[0.03]";
const field = "mt-1 w-full rounded-md border border-white/10 bg-black/25 px-2.5 py-1.5 text-[13px] text-zinc-100 outline-none focus:border-white/25";
const label = "block text-[12px] text-zinc-400";
const TONE: Record<string, string> = { succeeded: "text-emerald-300", failed: "text-rose-300", upstream_failed: "text-rose-300/80", running: "text-sky-300", queued: "text-zinc-300", waiting: "text-zinc-500", cancelled: "text-zinc-500", active: "text-emerald-300", paused: "text-zinc-400", draft: "text-zinc-400" };
const WORD: Record<string, string> = { succeeded: "Succeeded", failed: "Failed", upstream_failed: "Upstream failed", running: "Running", queued: "Queued", waiting: "Waiting", cancelled: "Cancelled", active: "Active", paused: "Paused", draft: "Waiting for first approval", schedule: "Scheduled", manual: "By hand", backfill: "Backfill" };
const when = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "UTC" }) + " UTC" : "—");
const duration = (a: string | null, b: string | null) => { if (!a || !b) return "—"; const s = Math.max(0, Math.round((Date.parse(b) - Date.parse(a)) / 1000)); return s < 90 ? `${s}s` : `${Math.round(s / 60)}m`; };
const say = (r: { error: string; message?: string | null }) => r.message || BATCH_ERROR_TEXT[r.error] || `Something went wrong (${r.error}).`;

function Status({ value }: { value: string }) {
  return <span className={`inline-flex items-baseline gap-1.5 whitespace-nowrap text-[12px] font-medium ${TONE[value] ?? "text-zinc-400"}`}><span aria-hidden="true" className="h-1.5 w-1.5 flex-none rounded-full bg-current" />{WORD[value] ?? value}</span>;
}

/** Run squares, newest last, so a row reads left to right like time. */
function RunStrip({ runs }: { runs: RunRow[] }) {
  if (!runs.length) return <span className="text-[12px] text-zinc-500">No runs yet</span>;
  return <span className="flex items-center gap-1" aria-label={`Last ${runs.length} runs`}>
    {[...runs].reverse().map((r) => <span key={r.id} title={`${WORD[r.status] ?? r.status} · ${when(r.logicalDate)}`}
      className={`h-3 w-3 rounded-[3px] ${r.status === "succeeded" ? "bg-emerald-400/80" : r.status === "failed" ? "bg-rose-400/80" : r.status === "running" ? "bg-sky-400/80" : "bg-zinc-600"}`} />)}
  </span>;
}

export function V19BatchPanel({ api }: { api: V19BatchApi }) {
  const [data, setData] = useState<Overview | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ text: string; tone: "ok" | "error" } | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [editing, setEditing] = useState<{ flowId?: string; definition?: Definition } | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const r = await api.read<Overview>("");
    if (r.ok) { setData(r.data); setLoadError(null); } else setLoadError(say(r));
  }, [api]);
  useEffect(() => { void load(); const t = setInterval(() => { if (document.visibilityState === "visible") void load(); }, 15_000); return () => clearInterval(t); }, [load]);

  const act = useCallback(async <T,>(body: Record<string, unknown>, done: string): Promise<T | null> => {
    setBusy(true); setNotice(null);
    try {
      const r = await api.act<T>(body);
      if (!r.ok) { setNotice({ text: say(r), tone: "error" }); return null; }
      setNotice({ text: done, tone: "ok" });
      await load();
      return r.data;
    } finally { setBusy(false); }
  }, [api, load]);

  const flow = data?.flows.find((f) => f.id === selected) ?? null;
  if (loadError && !data) return <div className={`${card} p-5`} role="alert"><p className="text-sm text-zinc-200">Run on V19 couldn't load.</p><p className="mt-1 text-[13px] text-zinc-400">{loadError}</p><button type="button" className={`${secondary} mt-3`} onClick={() => void load()}>Try again</button></div>;
  if (!data) return <div className={`${card} p-5 text-[13px] text-zinc-400`} role="status">Loading flows…</div>;

  return <div className="space-y-5" data-help-id="batches.v19">
    <header className="flex flex-wrap items-start justify-between gap-3">
      <div className="max-w-2xl">
        <h2 className="text-lg font-medium text-zinc-100">Run on V19</h2>
        <p className="mt-1 text-[13px] leading-5 text-zinc-400">Batch flows V19 runs itself, on your own server, beside the schedulers you connect. A flow only ever runs the version someone else approved, a freeze on its environment holds changes, and every run is sealed with what ran, who approved it and each attempt.</p>
      </div>
      {data.canOperate && data.servers.length > 0 && <button type="button" className={data.pendingChanges.length > 0 || flow ? secondary : primary} onClick={() => { setEditing({}); setSelected(null); }} data-help-id="batches.v19.new">New flow</button>}
    </header>

    {notice && <p role={notice.tone === "error" ? "alert" : "status"} className="flex items-center gap-2.5 rounded-xl border border-white/10 bg-white/[0.03] px-3.5 py-2.5 text-[13px] text-zinc-200"><span aria-hidden="true" className={`h-1.5 w-1.5 flex-none rounded-full ${notice.tone === "error" ? "bg-rose-400" : "bg-emerald-400"}`} />{notice.text}</p>}

    {data.servers.length === 0 && <section className={`${card} p-5`}>
      <p className="text-sm text-zinc-100">Add a server first</p>
      <p className="mt-1 text-[13px] leading-5 text-zinc-400">Flows run on one of your V19 Hosting servers, which asks V19 for work (no inbound port). Add one under Hosting with its one-line install, then come back.</p>
      {api.openHosting && <button type="button" className={`${secondary} mt-3`} onClick={api.openHosting}>Open Hosting</button>}
    </section>}

    {data.pendingChanges.length > 0 && <section aria-labelledby="v19-batch-pending" className={`${card} p-4`}>
      <h3 id="v19-batch-pending" className="text-[13px] font-medium text-zinc-100">Waiting for approval <span className="text-zinc-500">· {data.pendingChanges.length}</span></h3>
      <ul className="mt-3 space-y-3">{data.pendingChanges.map((c, i) => <PendingChange key={c.id} change={c} busy={busy} api={api} prominent={i === 0 && !editing}
        onDecide={(decision, note) => void act({ action: "decide", changeId: c.id, decision, note }, decision === "approve" ? `Approved. ${c.flowName} now runs this version.` : "Rejected. Nothing changed.")} />)}</ul>
    </section>}

    {editing && <FlowForm key={editing.flowId ?? "new"} data={data} initial={editing.definition} busy={busy} onCancel={() => setEditing(null)}
      onSubmit={async (definition, reason) => { const out = await act<{ flowId: string }>({ action: "propose", flowId: editing.flowId, definition, reason }, "Sent for approval. Someone else approves it before it runs."); if (out) { setEditing(null); setSelected(out.flowId); } }} />}

    {data.flows.length > 0 && <div className="grid gap-4 lg:grid-cols-[minmax(260px,32%)_minmax(0,1fr)]">
      <ul className={`${card} divide-y divide-white/6 self-start`} aria-label="Flows">{data.flows.map((f) => <li key={f.id}>
        <button type="button" onClick={() => { setSelected(f.id); setEditing(null); }} aria-current={f.id === selected || undefined}
          className={`w-full px-4 py-3 text-left hover:bg-white/[0.04] ${f.id === selected ? "bg-white/[0.06]" : ""}`}>
          <span className="flex items-center justify-between gap-2"><span className="truncate text-[13px] font-medium text-zinc-100">{f.name}</span><Status value={f.status} /></span>
          <span className="mt-1.5 flex items-center justify-between gap-2 text-[12px] text-zinc-500"><span>{f.schedule ? `${f.schedule} UTC` : "By hand"} · {f.taskCount} task{f.taskCount === 1 ? "" : "s"}</span><RunStrip runs={f.recentRuns} /></span>
        </button></li>)}</ul>
      {flow ? <FlowPanel key={flow.id} flow={flow} data={data} api={api} busy={busy} act={act} onEdit={(definition) => setEditing({ flowId: flow.id, definition })} />
        : <div className={`${card} grid place-items-center p-8 text-[13px] text-zinc-500`}>Choose a flow to see its tasks, runs and evidence.</div>}
    </div>}
    {data.flows.length === 0 && data.servers.length > 0 && !editing && <section className={`${card} p-5`}>
      <p className="text-sm text-zinc-100">No flows yet</p>
      <p className="mt-1 text-[13px] leading-5 text-zinc-400">A flow is a few container tasks with dependencies, retries, a schedule and an SLA. Create one and send it for approval; it starts running once someone else approves it.</p>
    </section>}
  </div>;
}

function PendingChange({ change, busy, api, prominent, onDecide }: { change: ChangeRow; busy: boolean; api: V19BatchApi; prominent: boolean; onDecide: (decision: "approve" | "reject", note: string) => void }) {
  const [note, setNote] = useState("");
  return <li className="rounded-md border border-white/8 p-3">
    <div className="flex flex-wrap items-baseline justify-between gap-2">
      <p className="text-[13px] text-zinc-100"><span className="font-medium">{change.flowName}</span> <span className="text-zinc-500">· version {change.baseVersion + 1}{change.mine ? " · your request" : ""}</span></p>
      <span className="font-mono text-[11px] text-zinc-500" title="SHA-256 of the exact definition that will run">{change.definitionDigest.slice(0, 12)}</span>
    </div>
    <ul className="mt-2 space-y-0.5 text-[12px] text-zinc-300">{change.summary.map((s, i) => <li key={i}>· {s.detail}</li>)}</ul>
    <p className="mt-2 text-[12px] text-zinc-400">Why: {change.reason}</p>
    <div className="mt-3 flex flex-wrap items-center gap-2">
      <input aria-label={`Note for ${change.flowName}`} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Note (optional)" className={`${field} mt-0 max-w-xs`} />
      <button type="button" className={prominent ? primary : secondary} disabled={busy} onClick={() => onDecide("approve", note)}>{change.mine ? "Approve my change" : "Approve"}</button>
      <button type="button" className={secondary} disabled={busy} onClick={() => onDecide("reject", note)}>Reject</button>
    </div>
    {change.mine && <p className="mt-2 text-[12px] text-zinc-500">{api.surface === "desktop" ? "Only the owner of a one-person workspace can approve their own change, after a sign-in in the last 12 hours. Otherwise ask another approver." : "Someone else approves this. In a one-person workspace, approve it from the V19 desktop app."}</p>}
  </li>;
}

function FlowPanel({ flow, data, api, busy, act, onEdit }: { flow: FlowRow; data: Overview; api: V19BatchApi; busy: boolean; act: <T>(body: Record<string, unknown>, done: string) => Promise<T | null>; onEdit: (definition: Definition) => void }) {
  const [detail, setDetail] = useState<FlowDetail | null>(null);
  const [runId, setRunId] = useState<string | null>(null);
  const [backfill, setBackfill] = useState(false);
  const load = useCallback(async () => { const r = await api.read<FlowDetail>(`flow=${encodeURIComponent(flow.id)}`); if (r.ok) setDetail(r.data); }, [api, flow.id]);
  useEffect(() => { void load(); }, [load, flow.recentRuns]);
  const def = flow.definition;
  // A flow that was never approved (its first change was rejected) can be proposed again from its last request.
  const editable = def ?? detail?.changes[0]?.definition ?? null;
  const levels = useMemo(() => def ? dagLevels(def.tasks) : [], [def]);
  const server = data.servers.find((s) => s.id === flow.serverId);
  const env = data.environments.find((e) => e.id === def?.environmentId);
  return <section className={`${card} min-w-0 p-4`} aria-label={`Flow ${flow.name}`}>
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div>
        <h3 className="text-base font-medium text-zinc-100">{flow.name}</h3>
        <p className="mt-1 text-[12px] text-zinc-400"><Status value={flow.status} /> · version {flow.version} · {server ? `${server.name}${server.online ? "" : " (offline)"}` : "no server"}{env ? ` · ${env.name}` : ""}{def?.slaMinutes ? ` · SLA ${def.slaMinutes} min` : ""}</p>
        <p className="mt-0.5 text-[12px] text-zinc-500">{def?.schedule ? `${def.schedule} UTC · next ${when(flow.nextRunAt)}` : "Runs by hand"}{def ? ` · ${def.image}` : ""}</p>
      </div>
      <div className="flex flex-wrap gap-2">
        {data.canOperate && flow.status === "active" && <button type="button" className={data.pendingChanges.length > 0 ? secondary : primary} disabled={busy} onClick={() => void act<{ runId: string }>({ action: "run", flowId: flow.id }, "Run started. Your server picks it up within about 10 seconds.").then((r) => r && setRunId(r.runId))}>Run now</button>}
        {data.canAdminister && flow.status === "active" && def?.schedule && <button type="button" className={secondary} onClick={() => setBackfill((v) => !v)} aria-expanded={backfill}>Backfill</button>}
        {data.canOperate && editable && !flow.pendingChangeId && <button type="button" className={secondary} onClick={() => onEdit(editable)}>{def ? "Propose a change" : "Propose again"}</button>}
        {data.canAdminister && flow.status !== "draft" && <button type="button" className={secondary} disabled={busy} onClick={() => void act({ action: flow.status === "paused" ? "resume" : "pause", flowId: flow.id }, flow.status === "paused" ? "Resumed." : "Paused. Scheduled runs stop until you resume.")}>{flow.status === "paused" ? "Resume" : "Pause"}</button>}
      </div>
    </div>
    {flow.pendingChangeId && <p className="mt-3 text-[12px] text-zinc-400">A change to this flow is waiting for approval above.</p>}
    {backfill && <BackfillForm busy={busy} onSubmit={(from, to, reason) => void act<{ runIds: string[] }>({ action: "backfill", flowId: flow.id, from, to, reason }, "Backfill queued, oldest first.").then((r) => r && setBackfill(false))} />}

    {levels.length > 0 && <div className="mt-4" aria-label="Task dependencies">
      <p className="text-[11px] uppercase tracking-[0.12em] text-zinc-500">Tasks</p>
      <ol className="mt-2 flex gap-2 overflow-x-auto pb-1">{levels.map((level, i) => <li key={i} className="flex min-w-36 flex-col gap-2">
        {level.map((name) => { const t = def!.tasks.find((x) => x.name === name)!; return <div key={name} className="rounded-md border border-white/10 bg-black/20 px-2.5 py-2">
          <p className="text-[12px] font-medium text-zinc-100">{name}</p>
          <p className="mt-0.5 truncate font-mono text-[11px] text-zinc-500" title={t.command}>{t.command}</p>
          <p className="mt-1 text-[11px] text-zinc-500">{t.dependsOn.length ? `after ${t.dependsOn.join(", ")}` : "starts first"}{t.retries ? ` · ${t.retries} retr${t.retries === 1 ? "y" : "ies"}` : ""} · {t.timeoutMinutes}m</p>
        </div>; })}
      </li>)}</ol>
    </div>}

    <div className="mt-5">
      <p className="text-[11px] uppercase tracking-[0.12em] text-zinc-500">Runs</p>
      {!detail ? <p className="mt-2 text-[12px] text-zinc-500">Loading runs…</p> : detail.runs.length === 0 ? <p className="mt-2 text-[12px] text-zinc-500">No runs yet.</p> :
        <table className="mt-2 w-full text-left text-[12px]"><thead className="text-zinc-500"><tr><th className="py-1 font-normal">For</th><th className="font-normal">Trigger</th><th className="font-normal">Status</th><th className="font-normal">Took</th><th className="font-normal">Evidence</th></tr></thead>
          <tbody>{detail.runs.map((r) => <tr key={r.id} className={`cursor-pointer border-t border-white/6 hover:bg-white/[0.03] ${r.id === runId ? "bg-white/[0.05]" : ""}`} onClick={() => setRunId(r.id)}>
            <td className="py-1.5"><button type="button" className="text-left text-zinc-200 underline-offset-2 hover:underline" onClick={() => setRunId(r.id)}>{when(r.logicalDate)}</button></td>
            <td className="text-zinc-400">{WORD[r.trigger] ?? r.trigger} · v{r.version}</td>
            <td><Status value={r.status} />{r.slaMissed && <span className="ml-1.5 text-[11px] text-rose-300">SLA missed</span>}</td>
            <td className="text-zinc-400">{duration(r.startedAt, r.finishedAt)}</td>
            <td className="font-mono text-[11px] text-zinc-500">{r.evidenceDigest ? r.evidenceDigest.slice(0, 12) : "—"}</td>
          </tr>)}</tbody></table>}
    </div>
    {runId && <RunPanel key={runId} runId={runId} api={api} canOperate={data.canOperate} busy={busy} act={act} onChanged={load} />}

    {detail && detail.changes.length > 0 && <details className="mt-5">
      <summary className="cursor-pointer text-[12px] text-zinc-400">Change history ({detail.changes.length})</summary>
      <ul className="mt-2 space-y-2 text-[12px]">{detail.changes.map((c) => <li key={c.id} className="rounded-md border border-white/6 px-3 py-2">
        <p className="text-zinc-300"><Status value={c.status === "approved" ? "succeeded" : c.status === "rejected" ? "failed" : "queued"} /> <span className="text-zinc-400">{c.status === "approved" ? `approved as version ${c.baseVersion + 1}` : c.status}{c.selfApproved ? " · self-approved" : ""} · {when(c.decidedAt ?? c.createdAt)}</span></p>
        <p className="mt-0.5 text-zinc-500">{c.summary.map((s) => s.detail).join(" · ")} — {c.reason}</p>
      </li>)}</ul>
    </details>}
  </section>;
}

function RunPanel({ runId, api, canOperate, busy, act, onChanged }: { runId: string; api: V19BatchApi; canOperate: boolean; busy: boolean; act: <T>(body: Record<string, unknown>, done: string) => Promise<T | null>; onChanged: () => void }) {
  const [detail, setDetail] = useState<RunDetail | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const finishedRef = useRef(false);
  const load = useCallback(async () => {
    const r = await api.read<RunDetail>(`run=${encodeURIComponent(runId)}`);
    if (!r.ok) return;
    setDetail(r.data);
    const done = !["queued", "running"].includes(r.data.run.status);
    if (done && !finishedRef.current) { finishedRef.current = true; onChanged(); }
    setOpen((o) => o ?? (r.data.tasks.find((t) => t.status === "failed") ?? r.data.tasks.find((t) => t.status === "running"))?.taskName ?? null);
  }, [api, runId, onChanged]);
  useEffect(() => { void load(); const t = setInterval(() => { if (!finishedRef.current) void load(); }, 3000); return () => clearInterval(t); }, [load]);
  if (!detail) return <p className="mt-3 text-[12px] text-zinc-500">Loading run…</p>;
  const active = detail.run.status === "queued" || detail.run.status === "running";
  return <div className="mt-3 rounded-md border border-white/8 p-3" aria-label="Run details">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <p className="text-[12px] text-zinc-300">Run for {when(detail.run.logicalDate)} · <Status value={detail.run.status} /></p>
      {canOperate && active && <button type="button" className={secondary} disabled={busy} onClick={() => void act({ action: "cancel", runId }, "Cancel requested. Running tasks stop within seconds.").then(() => void load())}>Cancel run</button>}
    </div>
    <ul className="mt-2 divide-y divide-white/6">{detail.tasks.map((t) => <li key={t.id}>
      <button type="button" className="flex w-full items-center justify-between gap-2 py-1.5 text-left" aria-expanded={open === t.taskName} onClick={() => setOpen(open === t.taskName ? null : t.taskName)}>
        <span className="text-[12px] text-zinc-200">{t.taskName}</span>
        <span className="text-[11px] text-zinc-500"><Status value={t.status} />{t.attempt > 1 ? ` · attempt ${t.attempt}` : ""}{t.exitCode !== null ? ` · exit ${t.exitCode}` : ""}{t.status === "queued" && t.notBefore ? ` · retry ${when(t.notBefore)}` : ""}</span>
      </button>
      {open === t.taskName && <pre className="mb-2 max-h-72 overflow-auto whitespace-pre-wrap rounded-md bg-black/40 p-2.5 font-mono text-[11px] leading-4 text-zinc-300">{t.logTail?.trim() || "No output yet."}</pre>}
    </li>)}</ul>
    {detail.run.evidenceDigest && <p className="mt-2 text-[11px] text-zinc-500">Sealed: SHA-256 <span className="font-mono text-zinc-400">{detail.run.evidenceDigest}</span> over this version's approval and every attempt.</p>}
  </div>;
}

function BackfillForm({ busy, onSubmit }: { busy: boolean; onSubmit: (from: string, to: string, reason: string) => void }) {
  const [from, setFrom] = useState(""); const [to, setTo] = useState(""); const [reason, setReason] = useState("");
  return <form className="mt-3 grid gap-2 rounded-md border border-white/8 p-3 sm:grid-cols-[1fr_1fr_2fr_auto] sm:items-end" onSubmit={(e) => { e.preventDefault(); onSubmit(new Date(`${from}Z`).toISOString(), new Date(`${to}Z`).toISOString(), reason); }}>
    <label className={label}>From (UTC)<input type="datetime-local" required value={from} onChange={(e) => setFrom(e.target.value)} className={field} /></label>
    <label className={label}>To (UTC)<input type="datetime-local" required value={to} onChange={(e) => setTo(e.target.value)} className={field} /></label>
    <label className={label}>Why<input required minLength={3} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Reload after the ledger fix" className={field} /></label>
    <button type="submit" className={primary} disabled={busy || !from || !to || reason.trim().length < 3}>Queue backfill</button>
    <p className="text-[11px] text-zinc-500 sm:col-span-4">Every schedule time in the range becomes one run (at most 100), oldest first. A freeze on the flow's environment blocks backfills.</p>
  </form>;
}

interface TaskDraft { name: string; command: string; dependsOn: string; retries: string; timeoutMinutes: string }
const blankTask = (): TaskDraft => ({ name: "", command: "", dependsOn: "", retries: "0", timeoutMinutes: "30" });

function FlowForm({ data, initial, busy, onSubmit, onCancel }: { data: Overview; initial?: Definition; busy: boolean; onSubmit: (d: Record<string, unknown>, reason: string) => void; onCancel: () => void }) {
  const [name, setName] = useState(initial?.name ?? "");
  const [serverId, setServerId] = useState(initial?.serverId ?? data.servers[0]?.id ?? "");
  const [environmentId, setEnvironmentId] = useState(initial?.environmentId ?? "");
  const [schedule, setSchedule] = useState(initial?.schedule ?? "0 2 * * *");
  const [image, setImage] = useState(initial?.image ?? "python:3.12-slim");
  const [sla, setSla] = useState(initial?.slaMinutes ? String(initial.slaMinutes) : "");
  const [maxActive, setMaxActive] = useState(String(initial?.maxActiveRuns ?? 1));
  const [env, setEnv] = useState(Object.entries(initial?.env ?? {}).map(([k, v]) => `${k}=${v}`).join("\n"));
  const [tasks, setTasks] = useState<TaskDraft[]>(initial?.tasks.map((t) => ({ name: t.name, command: t.command, dependsOn: t.dependsOn.join(", "), retries: String(t.retries), timeoutMinutes: String(t.timeoutMinutes) })) ?? [blankTask()]);
  const [reason, setReason] = useState("");
  const set = (i: number, patch: Partial<TaskDraft>) => setTasks((all) => all.map((t, j) => (j === i ? { ...t, ...patch } : t)));
  const submit = () => {
    const envObj: Record<string, string> = {};
    for (const line of env.split("\n").map((l) => l.trim()).filter(Boolean)) { const at = line.indexOf("="); if (at > 0) envObj[line.slice(0, at).trim()] = line.slice(at + 1); }
    const prior = new Map(initial?.tasks.map((t) => [t.name, t]));
    onSubmit({
      name: name.trim(), serverId, environmentId: environmentId || null, schedule: schedule.trim() || null, image: image.trim(),
      slaMinutes: sla.trim() ? Number(sla) : null, maxActiveRuns: Number(maxActive) || 1, env: envObj,
      tasks: tasks.map((t) => ({ name: t.name.trim(), command: t.command, dependsOn: t.dependsOn.split(",").map((d) => d.trim()).filter(Boolean), retries: Number(t.retries) || 0, retryDelaySeconds: prior.get(t.name.trim())?.retryDelaySeconds ?? 60, timeoutMinutes: Number(t.timeoutMinutes) || 30 })),
    }, reason);
  };
  return <form className={`${card} space-y-4 p-4`} aria-label={initial ? `Propose a change to ${initial.name}` : "New flow"} onSubmit={(e) => { e.preventDefault(); submit(); }}>
    <div className="flex items-baseline justify-between gap-2"><h3 className="text-[14px] font-medium text-zinc-100">{initial ? `Propose a change to ${initial.name}` : "New flow"}</h3><p className="text-[12px] text-zinc-500">Nothing runs until someone else approves it.</p></div>
    <div className="grid gap-3 sm:grid-cols-3">
      <label className={label}>Name<input required value={name} onChange={(e) => setName(e.target.value)} placeholder="nightly-ledger" className={field} /></label>
      <label className={label}>Runs on<select value={serverId} onChange={(e) => setServerId(e.target.value)} className={field}>{data.servers.map((s) => <option key={s.id} value={s.id}>{s.name}{s.online ? "" : " (offline)"}</option>)}</select></label>
      <label className={label}>Environment (freezes, approvers)<select value={environmentId} onChange={(e) => setEnvironmentId(e.target.value)} className={field}><option value="">None</option>{data.environments.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}</select></label>
      <label className={label}>Schedule (cron, UTC; empty = by hand)<input value={schedule} onChange={(e) => setSchedule(e.target.value)} placeholder="0 2 * * *" className={`${field} font-mono`} /></label>
      <label className={label}>Image<input required value={image} onChange={(e) => setImage(e.target.value)} className={`${field} font-mono`} /></label>
      <div className="grid grid-cols-2 gap-3">
        <label className={label}>SLA (minutes)<input inputMode="numeric" value={sla} onChange={(e) => setSla(e.target.value)} placeholder="90" className={field} /></label>
        <label className={label}>Runs at once<input inputMode="numeric" value={maxActive} onChange={(e) => setMaxActive(e.target.value)} className={field} /></label>
      </div>
    </div>
    <label className={label}>Environment values (one NAME=value per line; no secrets)<textarea rows={2} value={env} onChange={(e) => setEnv(e.target.value)} placeholder="REGION=us" className={`${field} font-mono`} /></label>
    <fieldset>
      <legend className="text-[12px] text-zinc-400">Tasks</legend>
      <ol className="mt-2 space-y-2">{tasks.map((t, i) => <li key={i} className="grid gap-2 rounded-md border border-white/8 p-2.5 sm:grid-cols-[140px_minmax(0,1fr)_150px_70px_80px_auto] sm:items-end">
        <label className={label}>Task<input required value={t.name} onChange={(e) => set(i, { name: e.target.value })} placeholder="extract" className={field} /></label>
        <label className={label}>Command<input required value={t.command} onChange={(e) => set(i, { command: e.target.value })} placeholder="python extract.py" className={`${field} font-mono`} /></label>
        <label className={label}>After (comma)<input value={t.dependsOn} onChange={(e) => set(i, { dependsOn: e.target.value })} placeholder="extract" className={field} /></label>
        <label className={label}>Retries<input inputMode="numeric" value={t.retries} onChange={(e) => set(i, { retries: e.target.value })} className={field} /></label>
        <label className={label}>Timeout (m)<input inputMode="numeric" value={t.timeoutMinutes} onChange={(e) => set(i, { timeoutMinutes: e.target.value })} className={field} /></label>
        <button type="button" className={secondary} disabled={tasks.length === 1} onClick={() => setTasks((all) => all.filter((_, j) => j !== i))} aria-label={`Remove task ${t.name || i + 1}`}>Remove</button>
      </li>)}</ol>
      <button type="button" className={`${secondary} mt-2`} onClick={() => setTasks((all) => [...all, blankTask()])}>Add task</button>
    </fieldset>
    <label className={label}>Why this change<input required minLength={3} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Nightly ledger load for finance" className={field} /></label>
    <div className="flex gap-2"><button type="submit" className={primary} disabled={busy}>Send for approval</button><button type="button" className={secondary} onClick={onCancel}>Cancel</button></div>
  </form>;
}

/** Same levels as lib/batch/batchKernel.ts topologicalLevels (kept here so this file stays free of server code). */
function dagLevels(tasks: Array<{ name: string; dependsOn: string[] }>): string[][] {
  const remaining = new Map(tasks.map((t) => [t.name, new Set(t.dependsOn)]));
  const levels: string[][] = [];
  while (remaining.size) {
    const ready = [...remaining].filter(([, d]) => d.size === 0).map(([n]) => n).sort();
    if (!ready.length) break;
    levels.push(ready);
    for (const n of ready) remaining.delete(n);
    for (const d of remaining.values()) for (const n of ready) d.delete(n);
  }
  return levels;
}
