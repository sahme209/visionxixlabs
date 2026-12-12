/**
 * V19 Batch — "Run on V19" (docs/product/v19-batch.md), shared by the desktop app (Batches → Run on V19) and the
 * web cockpit (Batch page, /control/batch). The host passes how to read and act; every rule is checked on the server.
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

interface Task { name: string; command: string; dependsOn: string[]; retries: number; retryDelaySeconds: number; timeoutMinutes: number; image?: string; serverId?: string; waitFor?: { everySeconds: number; timeoutMinutes: number }; runWhen?: "all_done" | "any_failed" }
interface Definition { name: string; serverId: string; environmentId: string | null; schedule: string | null; image: string; slaMinutes: number | null; maxActiveRuns: number; env: Record<string, string>; after?: string[]; secrets?: string[]; catchUp?: "all"; timezone?: string; params?: Record<string, string>; tasks: Task[] }
interface RunRow { id: string; status: string; trigger: string; logicalDate: string; slaMissed: boolean; startedAt: string | null; finishedAt: string | null; createdAt?: string; version?: number; evidenceDigest?: string | null; retryOfRunId?: string | null; retryForDate?: string | null; triggeredByRunId?: string | null; params?: Record<string, string> | null }
interface ChangeRow { id: string; flowId: string; flowName?: string; baseVersion: number; summary: Array<{ kind: string; detail: string }>; reason: string; requestedByUserId: string; createdAt: string; definitionDigest: string; mine?: boolean; status?: string; selfApproved?: boolean; decidedAt?: string | null; definition?: Definition }
interface FlowRow { id: string; name: string; status: string; version: number; schedule: string | null; taskCount: number; slaMinutes: number | null; nextRunAt: string | null; definition: Definition | null; recentRuns: RunRow[]; pendingChangeId: string | null; serverId: string | null }
interface Overview { canAdminister: boolean; canOperate: boolean; userId: string; servers: Array<{ id: string; name: string; online: boolean }>; environments: Array<{ id: string; name: string; tier: string }>; flows: FlowRow[]; pendingChanges: ChangeRow[]; needsYou?: NeedsYouItem[] }
interface NeedsYouItem { kind: "failed" | "late" | "approval" | "server_offline" | "missed_runs"; flowId: string; flowName: string; runId?: string; changeId?: string; since: string; mine?: boolean; missed?: { from: string; to: string; count: number; atLeast: boolean } }
interface Attempt { attempt: number; status: string; exitCode: number | null; reason: string | null; startedAt: string | null; finishedAt: string | null }
interface TaskRun { id: string; taskName: string; status: string; attempt: number; exitCode: number | null; logTail: string | null; attempts: Attempt[]; notBefore: string | null; startedAt?: string | null; finishedAt?: string | null; outputs?: Record<string, string> | null; serverId?: string | null }
interface RunDetail { run: RunRow & { definitionDigest?: string }; tasks: TaskRun[] }
interface FlowDetail { flow: { id: string; definitionDigest: string | null }; runs: RunRow[]; changes: ChangeRow[] }

const btn = "inline-flex min-h-8 items-center justify-center gap-1.5 rounded-md px-3 text-[13px] font-medium transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-zinc-300 disabled:cursor-not-allowed disabled:opacity-40";
const primary = `${btn} bg-zinc-100 text-zinc-950 hover:bg-white`;
const secondary = `${btn} border border-white/12 text-zinc-200 hover:bg-white/5`;
const card = "rounded-xl border border-white/8 bg-white/[0.03]";
const field = "mt-1 w-full rounded-md border border-white/10 bg-black/25 px-2.5 py-1.5 text-[13px] text-zinc-100 outline-none focus:border-white/25";
const label = "block text-[12px] text-zinc-400";
const TONE: Record<string, string> = { succeeded: "text-emerald-300", failed: "text-rose-300", upstream_failed: "text-rose-300/80", running: "text-sky-300", queued: "text-zinc-300", waiting: "text-zinc-500", cancelled: "text-zinc-500", skipped: "text-zinc-500", active: "text-emerald-300", paused: "text-zinc-400", draft: "text-zinc-400" };
const WORD: Record<string, string> = { succeeded: "Succeeded", failed: "Failed", upstream_failed: "Upstream failed", running: "Running", queued: "Queued", waiting: "Waiting", cancelled: "Cancelled", skipped: "Skipped", not_yet: "Not ready yet", active: "Active", paused: "Paused", draft: "Waiting for first approval", schedule: "Scheduled", manual: "By hand", backfill: "Backfill", retry: "Retry", upstream: "After upstream" };
const when = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "UTC" }) + " UTC" : "—");
/** "4 min ago" / "in 2 h", exact UTC time on hover. */
const ago = (iso: string | null | undefined, now = Date.now()) => {
  if (!iso) return "—";
  const d = Math.round((Date.parse(iso) - now) / 1000), a = Math.abs(d);
  const t = a < 45 ? "seconds" : a < 3600 ? `${Math.round(a / 60)} min` : a < 86_400 ? `${Math.round(a / 3600)} h` : `${Math.round(a / 86_400)} d`;
  return a < 45 ? (d > 0 ? "in a moment" : "just now") : d > 0 ? `in ${t}` : `${t} ago`;
};
function When({ iso, now }: { iso: string | null | undefined; now?: number }) { return <time dateTime={iso ?? undefined} title={when(iso)}>{ago(iso, now)}</time>; }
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
  const [focusRun, setFocusRun] = useState<{ flowId: string; runId: string } | null>(null);
  const [loadedAt, setLoadedAt] = useState(0);
  const [now, setNow] = useState(() => Date.now());

  const load = useCallback(async () => {
    const r = await api.read<Overview>("");
    if (r.ok) { setData(r.data); setLoadError(null); setLoadedAt(Date.now()); } else setLoadError(say(r));
  }, [api]);
  useEffect(() => { void load(); const t = setInterval(() => { if (document.visibilityState === "visible") void load(); }, 15_000); return () => clearInterval(t); }, [load]);
  // Relative times ("4 min ago") stay true without a reload.
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 20_000); return () => clearInterval(t); }, []);
  const openRun = useCallback((flowId: string, runId: string) => { setEditing(null); setSelected(flowId); setFocusRun({ flowId, runId }); }, []);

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

    <NeedsYou data={data} busy={busy} now={now} stale={loadError ? loadedAt : 0} api={api}
      onOpenRun={openRun} onReview={() => document.getElementById("v19-batch-pending")?.scrollIntoView({ behavior: "smooth", block: "start" })}
      onRetry={(item) => void act<{ runId: string; rerun: string[] }>({ action: "retry", runId: item.runId }, `Retrying the failed tasks of ${item.flowName}. Tasks that already succeeded are not run again.`).then((r) => r && openRun(item.flowId, r.runId))}
      onMissed={(item, decision) => void act<{ runIds: string[]; left: number }>({ action: "missed", flowId: item.flowId, decision }, decision === "leave" ? `Left the missed times of ${item.flowName} unrun. This is in the audit log.` : `Queued the missed times of ${item.flowName}, oldest first, as backfill runs (no SLA).`).then((r) => r && r.left > 0 && setNotice({ tone: "ok", text: `Queued ${r.runIds.length} missed times. ${r.left} older ones are still listed.` }))} />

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
          <span className="mt-1.5 flex items-center justify-between gap-2 text-[12px] text-zinc-500"><span>{f.schedule ? `${f.schedule} ${f.definition?.timezone ?? "UTC"}` : f.definition?.after?.length ? `After ${f.definition.after.join(", ")}` : "By hand"} · {f.taskCount} task{f.taskCount === 1 ? "" : "s"}</span><RunStrip runs={f.recentRuns} /></span>
        </button></li>)}</ul>
      {flow ? <FlowPanel key={flow.id} flow={flow} data={data} api={api} busy={busy} act={act} now={now} focusRunId={focusRun?.flowId === flow.id ? focusRun.runId : null} onEdit={(definition) => setEditing({ flowId: flow.id, definition })} />
        : <div className={`${card} grid place-items-center p-8 text-[13px] text-zinc-500`}>Choose a flow to see its tasks, runs and evidence.</div>}
    </div>}
    {data.flows.length === 0 && data.servers.length > 0 && !editing && <section className={`${card} p-5`}>
      <p className="text-sm text-zinc-100">No flows yet</p>
      <p className="mt-1 text-[13px] leading-5 text-zinc-400">A flow is a few container tasks with dependencies, retries, a schedule and an SLA. Create one and send it for approval; it starts running once someone else approves it.</p>
    </section>}
  </div>;
}

/**
 * What needs a person now, urgent first, with the action right there: a failure to retry or read, a run past its SLA,
 * a server that stopped checking in, a change waiting for someone's approval. Computed on the server from the latest
 * state, so a failure disappears as soon as a newer run exists.
 */
function missedWords(m: NonNullable<NeedsYouItem["missed"]>): string {
  const day = (iso: string) => new Date(iso).toISOString().slice(0, 16).replace("T", " ");
  const n = `${m.atLeast ? "at least " : ""}${m.count} schedule time${m.count === 1 ? "" : "s"}`;
  return m.count === 1 && !m.atLeast ? `${n} (${day(m.from)} UTC)` : `${n} (${day(m.from)} to ${day(m.to)} UTC)`;
}

function NeedsYou({ data, busy, now, stale, api, onOpenRun, onRetry, onReview, onMissed }: { data: Overview; busy: boolean; now: number; stale: number; api: V19BatchApi; onOpenRun: (flowId: string, runId: string) => void; onRetry: (item: NeedsYouItem & { runId: string }) => void; onReview: () => void; onMissed: (item: NeedsYouItem, decision: "run" | "leave") => void }) {
  const items = (data.needsYou ?? []).filter((i) => !(i.kind === "approval" && i.mine));
  const live = stale ? <span className="text-rose-300">Couldn't refresh · showing what V19 had <When iso={new Date(stale).toISOString()} now={now} /></span> : <span className="inline-flex items-center gap-1.5"><span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-emerald-400 motion-safe:animate-pulse" />Live</span>;
  if (!data.flows.length) return null;
  if (!items.length) return <section aria-label="Needs you" className="flex items-center justify-between gap-3 rounded-xl border border-white/8 bg-white/[0.03] px-4 py-3">
    <p className="flex items-center gap-2.5 text-[13px] text-zinc-200"><span aria-hidden="true" className="h-2 w-2 rounded-full bg-emerald-400" />All clear. Nothing needs you right now.</p>
    <p className="text-[12px] text-zinc-500">{live}</p>
  </section>;
  const text = (i: NeedsYouItem) => i.kind === "failed" ? <><b className="font-medium text-zinc-100">{i.flowName}</b> failed <When iso={i.since} now={now} /></>
    : i.kind === "late" ? <><b className="font-medium text-zinc-100">{i.flowName}</b> is past its SLA, started <When iso={i.since} now={now} /></>
    : i.kind === "server_offline" ? <><b className="font-medium text-zinc-100">{i.flowName}</b>: its server stopped checking in, so scheduled runs won't start</>
    : i.kind === "missed_runs" && i.missed ? <><b className="font-medium text-zinc-100">{i.flowName}</b> missed {missedWords(i.missed)} while paused or while V19 couldn&apos;t start runs</>
    : <>A change to <b className="font-medium text-zinc-100">{i.flowName}</b> waits for your approval, sent <When iso={i.since} now={now} /></>;
  const dot: Record<NeedsYouItem["kind"], string> = { failed: "bg-rose-400", late: "bg-rose-300", server_offline: "bg-zinc-300", missed_runs: "bg-zinc-300", approval: "bg-sky-300" };
  return <section aria-labelledby="v19-batch-needs" className="rounded-xl border border-white/10 bg-white/[0.04] p-3">
    <div className="flex items-center justify-between gap-3 px-1">
      <h3 id="v19-batch-needs" className="text-[13px] font-medium text-zinc-100">Needs you <span className="text-zinc-500">· {items.length}</span></h3>
      <p className="text-[12px] text-zinc-500">{live}</p>
    </div>
    <ul className="mt-2 space-y-1.5">{items.slice(0, 6).map((i, n) => <li key={`${i.kind}:${i.runId ?? i.changeId ?? i.flowId}`} className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-white/6 bg-black/20 px-3 py-2">
      <p className="flex min-w-0 items-center gap-2.5 text-[13px] text-zinc-300"><span aria-hidden="true" className={`h-2 w-2 flex-none rounded-full ${dot[i.kind]}`} /><span className="min-w-0">{text(i)}</span></p>
      <span className="flex gap-2">
        {i.kind === "failed" && i.runId && data.canOperate && <button type="button" className={n === 0 ? primary : secondary} disabled={busy} onClick={() => onRetry(i as NeedsYouItem & { runId: string })}>Retry failed tasks</button>}
        {(i.kind === "failed" || i.kind === "late") && i.runId && <button type="button" className={secondary} onClick={() => onOpenRun(i.flowId, i.runId!)}>{i.kind === "failed" ? "See what failed" : "Open run"}</button>}
        {i.kind === "server_offline" && api.openHosting && <button type="button" className={secondary} onClick={api.openHosting}>Check the server</button>}
        {i.kind === "approval" && <button type="button" className={n === 0 ? primary : secondary} onClick={onReview}>Review</button>}
        {i.kind === "missed_runs" && data.canAdminister && <>
          <button type="button" className={n === 0 ? primary : secondary} disabled={busy} onClick={() => onMissed(i, "run")}>Run them</button>
          <button type="button" className={secondary} disabled={busy} onClick={() => onMissed(i, "leave")}>Leave them</button>
        </>}
      </span>
    </li>)}</ul>
    {items.length > 6 && <p className="mt-2 px-1 text-[12px] text-zinc-500">And {items.length - 6} more below.</p>}
  </section>;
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

function FlowPanel({ flow, data, api, busy, act, now, focusRunId, onEdit }: { flow: FlowRow; data: Overview; api: V19BatchApi; busy: boolean; act: <T>(body: Record<string, unknown>, done: string) => Promise<T | null>; now: number; focusRunId: string | null; onEdit: (definition: Definition) => void }) {
  const [detail, setDetail] = useState<FlowDetail | null>(null);
  const [runId, setRunId] = useState<string | null>(focusRunId);
  useEffect(() => { if (focusRunId) setRunId(focusRunId); }, [focusRunId]);
  const [backfill, setBackfill] = useState(false);
  const load = useCallback(async () => { const r = await api.read<FlowDetail>(`flow=${encodeURIComponent(flow.id)}`); if (r.ok) setDetail(r.data); }, [api, flow.id]);
  useEffect(() => { void load(); }, [load, flow.recentRuns]);
  const def = flow.definition;
  // A flow that was never approved (its first change was rejected) can be proposed again from its last request.
  const editable = def ?? detail?.changes[0]?.definition ?? null;
  const levels = useMemo(() => def ? dagLevels(def.tasks) : [], [def]);
  const server = data.servers.find((s) => s.id === flow.serverId);
  const env = data.environments.find((e) => e.id === def?.environmentId);
  const serverName = (id: string | undefined) => { const x = data.servers.find((s) => s.id === id); return x ? `${x.name}${x.online ? "" : " (offline)"}` : "a server that was removed"; };
  const otherServers = def ? [...new Set(def.tasks.map((t) => t.serverId).filter((id): id is string => Boolean(id)))] : [];
  const [settings, setSettings] = useState<Record<string, string> | null>(null);
  const startRun = (params?: Record<string, string>) => void act<{ runId: string }>({ action: "run", flowId: flow.id, ...(params ? { params } : {}) }, "Run started. Your server picks it up within about 10 seconds.").then((r) => { if (r) { setRunId(r.runId); setSettings(null); } });
  return <section className={`${card} min-w-0 p-4`} aria-label={`Flow ${flow.name}`}>
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div>
        <h3 className="text-base font-medium text-zinc-100">{flow.name}</h3>
        <p className="mt-1 text-[12px] text-zinc-400"><Status value={flow.status} /> · version {flow.version} · {server ? `${server.name}${server.online ? "" : " (offline)"}` : "no server"}{otherServers.length ? ` + ${otherServers.length} more server${otherServers.length === 1 ? "" : "s"}` : ""}{env ? ` · ${env.name}` : ""}{def?.slaMinutes ? ` · SLA ${def.slaMinutes} min` : ""}</p>
        <p className="mt-0.5 text-[12px] text-zinc-500">{def?.schedule ? `${def.schedule} ${def.timezone ?? "UTC"} · next ${when(flow.nextRunAt)}` : def?.after?.length ? "No schedule" : "Runs by hand"}{def ? ` · ${def.image}` : ""}</p>
        <FlowLinks name={flow.name} after={def?.after ?? []} flows={data.flows} />
      </div>
      <div className="flex flex-wrap gap-2">
        {data.canOperate && flow.status === "active" && <button type="button" className={data.pendingChanges.length > 0 || (data.needsYou?.length ?? 0) > 0 ? secondary : primary} disabled={busy} aria-expanded={def?.params ? settings !== null : undefined} onClick={() => (def?.params ? setSettings(settings ? null : { ...def.params }) : startRun())}>Run now</button>}
        {data.canAdminister && flow.status === "active" && def?.schedule && <button type="button" className={secondary} onClick={() => setBackfill((v) => !v)} aria-expanded={backfill}>Backfill</button>}
        {data.canOperate && editable && !flow.pendingChangeId && <button type="button" className={secondary} onClick={() => onEdit(editable)}>{def ? "Propose a change" : "Propose again"}</button>}
        {data.canAdminister && flow.status !== "draft" && <button type="button" className={secondary} disabled={busy} onClick={() => void act({ action: flow.status === "paused" ? "resume" : "pause", flowId: flow.id }, flow.status === "paused" ? "Resumed." : "Paused. Scheduled runs stop until you resume.")}>{flow.status === "paused" ? "Resume" : "Pause"}</button>}
      </div>
    </div>
    {flow.pendingChangeId && <p className="mt-3 text-[12px] text-zinc-400">A change to this flow is waiting for approval above.</p>}
    {settings && def?.params && <form className="mt-3 grid gap-2 rounded-md border border-white/8 p-3 sm:grid-cols-3 sm:items-end" aria-label="Run settings" onSubmit={(e) => { e.preventDefault(); startRun(settings); }}>
      {Object.keys(def.params).map((k) => <label key={k} className={label}><span className="font-mono">{k}</span><input value={settings[k] ?? ""} maxLength={200} onChange={(e) => setSettings({ ...settings, [k]: e.target.value })} className={field} /></label>)}
      <button type="submit" className={primary} disabled={busy}>Start run</button>
      <p className="text-[11px] text-zinc-500 sm:col-span-3">These are the settings this flow's approved version allows. Tasks read them as V19_PARAM_&lt;NAME&gt;; values you change are recorded with the run.</p>
    </form>}
    {backfill && <BackfillForm busy={busy} onSubmit={(from, to, reason) => void act<{ runIds: string[] }>({ action: "backfill", flowId: flow.id, from, to, reason }, "Backfill queued, oldest first.").then((r) => r && setBackfill(false))} />}

    {levels.length > 0 && <div className="mt-4" aria-label="Task dependencies">
      <p className="text-[11px] uppercase tracking-[0.12em] text-zinc-500">Tasks</p>
      <ol className="mt-2 flex gap-2 overflow-x-auto pb-1">{levels.map((level, i) => <li key={i} className="flex min-w-36 flex-col gap-2">
        {level.map((name) => { const t = def!.tasks.find((x) => x.name === name)!; return <div key={name} className="rounded-md border border-white/10 bg-black/20 px-2.5 py-2">
          <p className="text-[12px] font-medium text-zinc-100">{name}</p>
          <p className="mt-0.5 truncate font-mono text-[11px] text-zinc-500" title={t.command}>{t.command}</p>
          <p className="mt-1 text-[11px] text-zinc-500">{t.dependsOn.length ? `after ${t.dependsOn.join(", ")}` : "starts first"}{t.retries ? ` · ${t.retries} retr${t.retries === 1 ? "y" : "ies"}` : ""} · {t.timeoutMinutes}m</p>
          {(t.waitFor || t.runWhen || t.image || t.serverId) && <p className="mt-0.5 text-[11px] text-zinc-400">{[t.waitFor ? `waits up to ${waitWords(t.waitFor.timeoutMinutes)}, checks every ${t.waitFor.everySeconds}s` : "", t.runWhen === "all_done" ? "clean-up: runs whatever happened" : t.runWhen === "any_failed" ? "runs only after a failure" : "", t.image ?? "", t.serverId ? `on ${serverName(t.serverId)}` : ""].filter(Boolean).join(" · ")}</p>}
        </div>; })}
      </li>)}</ol>
    </div>}

    <div className="mt-5">
      <p className="text-[11px] uppercase tracking-[0.12em] text-zinc-500">Runs</p>
      {!detail ? <p className="mt-2 text-[12px] text-zinc-500">Loading runs…</p> : detail.runs.length === 0 ? <p className="mt-2 text-[12px] text-zinc-500">No runs yet.</p> :
        <RunTimeline runs={detail.runs} selected={runId} now={now} onSelect={setRunId} />}
    </div>
    {runId && <RunPanel key={runId} runId={runId} api={api} canOperate={data.canOperate} busy={busy} act={act} now={now} onChanged={load} onOpenRun={setRunId} />}

    {detail && detail.changes.length > 0 && <details className="mt-5">
      <summary className="cursor-pointer text-[12px] text-zinc-400">Change history ({detail.changes.length})</summary>
      <ul className="mt-2 space-y-2 text-[12px]">{detail.changes.map((c) => <li key={c.id} className="rounded-md border border-white/6 px-3 py-2">
        <p className="text-zinc-300"><Status value={c.status === "approved" ? "succeeded" : c.status === "rejected" ? "failed" : "queued"} /> <span className="text-zinc-400">{c.status === "approved" ? `approved as version ${c.baseVersion + 1}` : c.status}{c.selfApproved ? " · self-approved" : ""} · {when(c.decidedAt ?? c.createdAt)}</span></p>
        <p className="mt-0.5 text-zinc-500">{c.summary.map((s) => s.detail).join(" · ")} — {c.reason}</p>
      </li>)}</ul>
    </details>}
  </section>;
}

const waitWords = (minutes: number) => (minutes % 60 === 0 ? `${minutes / 60} h` : `${minutes} min`);
const BAR: Record<string, string> = { not_yet: "bg-zinc-500/60", skipped: "bg-zinc-700",  succeeded: "bg-emerald-400/75", failed: "bg-rose-400/80", timed_out: "bg-rose-400/80", upstream_failed: "bg-rose-400/30", running: "bg-sky-400/80", queued: "bg-zinc-500/60", waiting: "bg-zinc-700", cancelled: "bg-zinc-600" };
const end = (r: { status: string; finishedAt: string | null }, now: number) => (r.finishedAt ? Date.parse(r.finishedAt) : r.status === "running" ? now : null);

/** Runs as bars on one scale (how long each took), newest first; a running bar grows live. */
function RunTimeline({ runs, selected, now, onSelect }: { runs: RunRow[]; selected: string | null; now: number; onSelect: (id: string) => void }) {
  const span = (r: RunRow) => { const a = r.startedAt ? Date.parse(r.startedAt) : null, b = end(r, now); return a && b ? Math.max(1, b - a) : 0; };
  const longest = Math.max(1, ...runs.map(span));
  return <ol className="mt-2 space-y-1" aria-label="Runs, newest first">{runs.slice(0, 20).map((r) => {
    const w = span(r), forDate = r.retryForDate ?? (r.trigger === "retry" ? null : r.logicalDate);
    return <li key={r.id}><button type="button" onClick={() => onSelect(r.id)} aria-current={r.id === selected || undefined}
      className={`grid w-full grid-cols-[minmax(0,9rem)_minmax(0,1fr)_auto] items-center gap-3 rounded-md px-2 py-1.5 text-left text-[12px] hover:bg-white/[0.04] ${r.id === selected ? "bg-white/[0.06]" : ""}`}>
      <span className="min-w-0">
        <span className="block truncate text-zinc-200"><When iso={r.createdAt ?? r.startedAt ?? r.logicalDate} now={now} /></span>
        <span className="block truncate text-[11px] text-zinc-500">{WORD[r.trigger] ?? r.trigger}{r.version ? ` · v${r.version}` : ""}{forDate && r.trigger !== "manual" ? ` · for ${when(forDate)}` : ""}</span>
      </span>
      <span className="relative h-2.5 rounded-[3px] bg-white/[0.04]" aria-hidden="true">
        <span className={`absolute inset-y-0 left-0 rounded-[3px] ${BAR[r.status] ?? "bg-zinc-600"} ${r.status === "running" ? "motion-safe:animate-pulse" : ""}`} style={{ width: w ? `${Math.max(2, (w / longest) * 100)}%` : "2%" }} />
      </span>
      <span className="flex items-center gap-2 whitespace-nowrap"><Status value={r.status} />{r.slaMissed && <span className="text-[11px] text-rose-300">SLA missed</span>}<span className="w-10 text-right text-zinc-500">{duration(r.startedAt, r.finishedAt ?? (r.status === "running" ? new Date(now).toISOString() : null))}</span></span>
    </button></li>;
  })}</ol>;
}

/** What starts this flow and what it starts: the "runs after" links across flows, both directions. */
function FlowLinks({ name, after, flows }: { name: string; after: string[]; flows: FlowRow[] }) {
  const starts = flows.filter((f) => f.definition?.after?.includes(name)).map((f) => f.name);
  if (!after.length && !starts.length) return null;
  const chip = (n: string) => <span key={n} className="rounded-md border border-white/10 bg-black/20 px-1.5 py-0.5 font-mono text-[11px] text-zinc-300">{n}</span>;
  return <p className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[12px] text-zinc-500">
    {after.length > 0 && <><span>Runs after</span>{after.map(chip)}<span>succeed{after.length > 1 ? " for the same day" : ""}</span></>}
    {after.length > 0 && starts.length > 0 && <span aria-hidden="true">·</span>}
    {starts.length > 0 && <><span>then starts</span>{starts.map(chip)}</>}
  </p>;
}

function RunPanel({ runId, api, canOperate, busy, act, now, onChanged, onOpenRun }: { runId: string; api: V19BatchApi; canOperate: boolean; busy: boolean; act: <T>(body: Record<string, unknown>, done: string) => Promise<T | null>; now: number; onChanged: () => void; onOpenRun: (id: string) => void }) {
  const [detail, setDetail] = useState<RunDetail | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [tick, setTick] = useState(() => Date.now());
  const finishedRef = useRef(false);
  const load = useCallback(async () => {
    const r = await api.read<RunDetail>(`run=${encodeURIComponent(runId)}`);
    if (!r.ok) return;
    setDetail(r.data);
    setTick(Date.now());
    const done = !["queued", "running"].includes(r.data.run.status);
    if (done && !finishedRef.current) { finishedRef.current = true; onChanged(); }
    setOpen((o) => o ?? (r.data.tasks.find((t) => t.status === "failed") ?? r.data.tasks.find((t) => t.status === "running"))?.taskName ?? null);
  }, [api, runId, onChanged]);
  useEffect(() => { void load(); const t = setInterval(() => { if (!finishedRef.current) void load(); }, 3000); return () => clearInterval(t); }, [load]);
  if (!detail) return <p className="mt-3 text-[12px] text-zinc-500">Loading run…</p>;
  const run = detail.run;
  const active = run.status === "queued" || run.status === "running";
  const clock = active ? Math.max(now, tick) : now;
  // One time scale for the whole run: every attempt of every task is a bar on it.
  const bars = detail.tasks.map((t) => {
    const done = t.attempts.map((a) => ({ status: a.status, from: a.startedAt ? Date.parse(a.startedAt) : null, to: a.finishedAt ? Date.parse(a.finishedAt) : null, n: a.attempt, exit: a.exitCode, reason: a.reason }));
    const current = t.status === "running" && t.startedAt ? [{ status: "running", from: Date.parse(t.startedAt), to: clock, n: t.attempt, exit: null, reason: null }] : [];
    return { t, segs: [...done, ...current].filter((x) => x.from !== null && x.to !== null) as Array<{ status: string; from: number; to: number; n: number; exit: number | null; reason: string | null }> };
  });
  const all = bars.flatMap((b) => b.segs);
  const t0 = all.length ? Math.min(...all.map((x) => x.from)) : 0, t1 = all.length ? Math.max(...all.map((x) => x.to), active ? clock : 0) : 1;
  const pos = (x: number) => `${((x - t0) / Math.max(1, t1 - t0)) * 100}%`;
  const failed = detail.tasks.filter((t) => t.status !== "succeeded").length;
  const retryable = canOperate && (run.status === "failed" || run.status === "cancelled") && failed > 0;
  return <div className="mt-3 rounded-xl border border-white/8 bg-black/10 p-3" aria-label="Run details">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <p className="text-[12px] text-zinc-300"><Status value={run.status} /> <span className="text-zinc-500">· {WORD[run.trigger] ?? run.trigger} · started <When iso={run.startedAt ?? run.createdAt} now={now} />{run.retryForDate ? ` · data for ${when(run.retryForDate)}` : run.trigger !== "manual" ? ` · for ${when(run.logicalDate)}` : ""}</span>
        {run.triggeredByRunId && <span className="text-zinc-500"> · started when its upstream flows succeeded</span>}
        {run.retryOfRunId && <> <button type="button" className="text-[12px] text-zinc-400 underline underline-offset-2 hover:text-zinc-200" onClick={() => onOpenRun(run.retryOfRunId!)}>retry of an earlier run</button></>}</p>
      <span className="flex gap-2">
        {retryable && <button type="button" className={primary} disabled={busy} onClick={() => void act<{ runId: string }>({ action: "retry", runId }, `Retrying ${failed} task${failed === 1 ? "" : "s"} on the same approved version. Tasks that succeeded are not run again.`).then((r) => r && onOpenRun(r.runId))}>Retry failed tasks</button>}
        {canOperate && active && <button type="button" className={secondary} disabled={busy} onClick={() => void act({ action: "cancel", runId }, "Cancel requested. Running tasks stop within seconds.").then(() => void load())}>Cancel run</button>}
      </span>
    </div>
    <ul className="mt-3 space-y-0.5">{bars.map(({ t, segs }) => <li key={t.id}>
      <button type="button" className="grid w-full grid-cols-[minmax(0,8rem)_minmax(0,1fr)_auto] items-center gap-3 rounded-md px-1.5 py-1 text-left hover:bg-white/[0.04]" aria-expanded={open === t.taskName} onClick={() => setOpen(open === t.taskName ? null : t.taskName)}>
        <span className="truncate text-[12px] text-zinc-200">{t.taskName}</span>
        <span className="relative h-3 rounded-[3px] bg-white/[0.03]" aria-hidden="true">
          {segs.map((g, k) => <span key={k} title={`Attempt ${g.n}: ${WORD[g.status] ?? g.status}${g.exit !== null ? ` (exit ${g.exit})` : ""}${g.reason ? ` · ${g.reason}` : ""}`}
            className={`absolute inset-y-0 rounded-[3px] ${BAR[g.status] ?? "bg-zinc-600"} ${g.status === "running" ? "motion-safe:animate-pulse" : ""}`} style={{ left: pos(g.from), width: `max(3px, calc(${pos(g.to)} - ${pos(g.from)}))` }} />)}
          {!segs.length && <span className={`absolute inset-y-0 left-0 w-full rounded-[3px] ${t.status === "succeeded" ? "border border-dashed border-emerald-400/40" : t.status === "upstream_failed" ? "border border-dashed border-rose-400/30" : ""}`} />}
        </span>
        <span className="text-[11px] text-zinc-500"><Status value={t.status} />{!segs.length && t.status === "succeeded" ? " · carried over" : ""}{t.attempt > 1 ? ` · attempt ${t.attempt}` : ""}{t.exitCode !== null ? ` · exit ${t.exitCode}` : ""}{t.status === "queued" && t.notBefore ? (t.attempts[t.attempts.length - 1]?.status === "not_yet" ? ` · not ready yet, checks again ${ago(t.notBefore, clock)}` : ` · retry ${ago(t.notBefore, clock)}`) : ""}</span>
      </button>
      {open === t.taskName && t.outputs && Object.keys(t.outputs).length > 0 && <p className="mb-1 ml-1.5 text-[11px] text-zinc-400">Handed on: {Object.entries(t.outputs).map(([k, v]) => <span key={k} className="mr-2 font-mono text-zinc-300">{k}={v}</span>)}</p>}
      {open === t.taskName && <pre className="mb-2 ml-1.5 max-h-72 overflow-auto whitespace-pre-wrap rounded-md bg-black/40 p-2.5 font-mono text-[11px] leading-4 text-zinc-300">{t.logTail?.trim() || "No output yet."}</pre>}
    </li>)}</ul>
    {all.length > 0 && <p className="mt-1.5 flex justify-between px-1.5 text-[11px] text-zinc-600"><span>{when(new Date(t0).toISOString())}</span><span>{active ? "now" : when(new Date(t1).toISOString())}</span></p>}
    {run.params && Object.keys(run.params).length > 0 && <p className="mt-2 text-[11px] text-zinc-500">Started with {Object.entries(run.params).map(([k, v]) => <span key={k} className="mr-2 font-mono text-zinc-400">{k}={v}</span>)}</p>}
    {run.evidenceDigest && <p className="mt-2 text-[11px] text-zinc-500">Sealed: SHA-256 <span className="font-mono text-zinc-400">{run.evidenceDigest}</span> over this version's approval and every attempt.</p>}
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

interface TaskDraft { name: string; command: string; dependsOn: string; retries: string; timeoutMinutes: string; image: string; serverId: string; runWhen: "" | "all_done" | "any_failed"; waits: boolean; waitEvery: string; waitMinutes: string; more: boolean }
const blankTask = (): TaskDraft => ({ name: "", command: "", dependsOn: "", retries: "0", timeoutMinutes: "30", image: "", serverId: "", runWhen: "", waits: false, waitEvery: "60", waitMinutes: "60", more: false });
const ZONES = ["America/New_York", "America/Chicago", "America/Denver", "America/Los_Angeles", "America/Sao_Paulo", "Europe/London", "Europe/Berlin", "Europe/Paris", "Asia/Dubai", "Asia/Karachi", "Asia/Kolkata", "Asia/Singapore", "Asia/Tokyo", "Australia/Sydney"];
const pairs = (o: Record<string, string> | undefined) => Object.entries(o ?? {}).map(([k, v]) => `${k}=${v}`).join("\n");
const unpairs = (text: string) => { const o: Record<string, string> = {}; for (const line of text.split("\n").map((l) => l.trim()).filter(Boolean)) { const at = line.indexOf("="); if (at > 0) o[line.slice(0, at).trim()] = line.slice(at + 1); } return o; };

function FlowForm({ data, initial, busy, onSubmit, onCancel }: { data: Overview; initial?: Definition; busy: boolean; onSubmit: (d: Record<string, unknown>, reason: string) => void; onCancel: () => void }) {
  const [name, setName] = useState(initial?.name ?? "");
  const [serverId, setServerId] = useState(initial?.serverId ?? data.servers[0]?.id ?? "");
  const [environmentId, setEnvironmentId] = useState(initial?.environmentId ?? "");
  const [schedule, setSchedule] = useState(initial?.schedule ?? "0 2 * * *");
  const [image, setImage] = useState(initial?.image ?? "python:3.12-slim");
  const [sla, setSla] = useState(initial?.slaMinutes ? String(initial.slaMinutes) : "");
  const [maxActive, setMaxActive] = useState(String(initial?.maxActiveRuns ?? 1));
  const [env, setEnv] = useState(pairs(initial?.env));
  const [params, setParams] = useState(pairs(initial?.params));
  const [secrets, setSecrets] = useState((initial?.secrets ?? []).join(", "));
  const [timezone, setTimezone] = useState(initial?.timezone ?? "");
  const [tasks, setTasks] = useState<TaskDraft[]>(initial?.tasks.map((t) => ({ name: t.name, command: t.command, dependsOn: t.dependsOn.join(", "), retries: String(t.retries), timeoutMinutes: String(t.timeoutMinutes), image: t.image ?? "", serverId: t.serverId ?? "", runWhen: t.runWhen ?? "", waits: Boolean(t.waitFor), waitEvery: String(t.waitFor?.everySeconds ?? 60), waitMinutes: String(t.waitFor?.timeoutMinutes ?? 60), more: Boolean(t.image || t.serverId || t.runWhen || t.waitFor) })) ?? [blankTask()]);
  const [after, setAfter] = useState((initial?.after ?? []).join(", "));
  const [catchUp, setCatchUp] = useState<"latest" | "all">(initial?.catchUp ?? "latest");
  const [reason, setReason] = useState("");
  const set = (i: number, patch: Partial<TaskDraft>) => setTasks((all) => all.map((t, j) => (j === i ? { ...t, ...patch } : t)));
  const submit = () => {
    const envObj = unpairs(env);
    const prior = new Map(initial?.tasks.map((t) => [t.name, t]));
    onSubmit({
      name: name.trim(), serverId, environmentId: environmentId || null, schedule: schedule.trim() || null, image: image.trim(),
      slaMinutes: sla.trim() ? Number(sla) : null, maxActiveRuns: Number(maxActive) || 1, env: envObj,
      after: after.split(",").map((a) => a.trim()).filter(Boolean), catchUp, timezone: timezone.trim() || null, params: unpairs(params),
      secrets: secrets.split(",").map((x) => x.trim()).filter(Boolean),
      tasks: tasks.map((t) => ({ name: t.name.trim(), command: t.command, dependsOn: t.dependsOn.split(",").map((d) => d.trim()).filter(Boolean), retries: Number(t.retries) || 0, retryDelaySeconds: prior.get(t.name.trim())?.retryDelaySeconds ?? 60, timeoutMinutes: Number(t.timeoutMinutes) || 30,
        image: t.image.trim() || null, serverId: t.serverId || null, runWhen: t.runWhen || null,
        waitFor: t.waits ? { everySeconds: Number(t.waitEvery) || 60, timeoutMinutes: Number(t.waitMinutes) || 60 } : null })),
    }, reason);
  };
  return <form className={`${card} space-y-4 p-4`} aria-label={initial ? `Propose a change to ${initial.name}` : "New flow"} onSubmit={(e) => { e.preventDefault(); submit(); }}>
    <div className="flex items-baseline justify-between gap-2"><h3 className="text-[14px] font-medium text-zinc-100">{initial ? `Propose a change to ${initial.name}` : "New flow"}</h3><p className="text-[12px] text-zinc-500">Nothing runs until someone else approves it.</p></div>
    <div className="grid gap-3 sm:grid-cols-3">
      <label className={label}>Name<input required value={name} onChange={(e) => setName(e.target.value)} placeholder="nightly-ledger" className={field} /></label>
      <label className={label}>Runs on<select value={serverId} onChange={(e) => setServerId(e.target.value)} className={field}>{data.servers.map((s) => <option key={s.id} value={s.id}>{s.name}{s.online ? "" : " (offline)"}</option>)}</select></label>
      <label className={label}>Environment (freezes, approvers)<select value={environmentId} onChange={(e) => setEnvironmentId(e.target.value)} className={field}><option value="">None</option>{data.environments.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}</select></label>
      <label className={label}>Runs after (flows, comma; when they all succeed)<input value={after} onChange={(e) => setAfter(e.target.value)} placeholder="nightly-ledger" list="v19-batch-flow-names" className={field} />
        <datalist id="v19-batch-flow-names">{data.flows.filter((f) => f.name !== initial?.name).map((f) => <option key={f.id} value={f.name} />)}</datalist></label>
      <label className={label}>Schedule (cron; empty = by hand)<input value={schedule} onChange={(e) => setSchedule(e.target.value)} placeholder="0 2 * * *" className={`${field} font-mono`} /></label>
      <label className={label}>Time zone (empty = UTC)<input value={timezone} onChange={(e) => setTimezone(e.target.value)} placeholder="UTC" list="v19-batch-zones" className={field} />
        <datalist id="v19-batch-zones">{ZONES.map((z) => <option key={z} value={z} />)}</datalist></label>
      <label className={label}>Missed schedule times (after an outage)<select value={catchUp} onChange={(e) => setCatchUp(e.target.value === "all" ? "all" : "latest")} className={field}><option value="latest">Run only the latest</option><option value="all">Run each, oldest first (up to 24)</option></select></label>
      <label className={label}>Image<input required value={image} onChange={(e) => setImage(e.target.value)} className={`${field} font-mono`} /></label>
      <div className="grid grid-cols-2 gap-3">
        <label className={label}>SLA (minutes)<input inputMode="numeric" value={sla} onChange={(e) => setSla(e.target.value)} placeholder="90" className={field} /></label>
        <label className={label}>Runs at once<input inputMode="numeric" value={maxActive} onChange={(e) => setMaxActive(e.target.value)} className={field} /></label>
      </div>
    </div>
    <div className="grid gap-3 sm:grid-cols-3">
      <label className={label}>Environment values (one NAME=value per line; no secrets)<textarea rows={2} value={env} onChange={(e) => setEnv(e.target.value)} placeholder="REGION=us" className={`${field} font-mono`} /></label>
      <label className={label}>Run settings (NAME=default per line; can be changed when a run is started by hand)<textarea rows={2} value={params} onChange={(e) => setParams(e.target.value)} placeholder="FULL_RELOAD=no" className={`${field} font-mono`} /></label>
      <label className={label}>V19 Secrets the tasks receive (names, comma)<textarea rows={2} value={secrets} onChange={(e) => setSecrets(e.target.value)} placeholder="warehouse-password" className={`${field} font-mono`} /></label>
    </div>
    <fieldset>
      <legend className="text-[12px] text-zinc-400">Tasks</legend>
      <ol className="mt-2 space-y-2">{tasks.map((t, i) => <li key={i} className="rounded-md border border-white/8 p-2.5"><div className="grid gap-2 sm:grid-cols-[140px_minmax(0,1fr)_150px_70px_80px_auto_auto] sm:items-end">
        <label className={label}>Task<input required value={t.name} onChange={(e) => set(i, { name: e.target.value })} placeholder="extract" className={field} /></label>
        <label className={label}>Command<input required value={t.command} onChange={(e) => set(i, { command: e.target.value })} placeholder="python extract.py" className={`${field} font-mono`} /></label>
        <label className={label}>After (comma)<input value={t.dependsOn} onChange={(e) => set(i, { dependsOn: e.target.value })} placeholder="extract" className={field} /></label>
        <label className={label}>Retries<input inputMode="numeric" value={t.retries} onChange={(e) => set(i, { retries: e.target.value })} className={field} /></label>
        <label className={label}>Timeout (m)<input inputMode="numeric" value={t.timeoutMinutes} onChange={(e) => set(i, { timeoutMinutes: e.target.value })} className={field} /></label>
        <button type="button" className={secondary} aria-expanded={t.more} onClick={() => set(i, { more: !t.more })} aria-label={`More options for task ${t.name || i + 1}`}>More</button>
        <button type="button" className={secondary} disabled={tasks.length === 1} onClick={() => setTasks((all) => all.filter((_, j) => j !== i))} aria-label={`Remove task ${t.name || i + 1}`}>Remove</button>
      </div>
      {t.more && <div className="mt-2 grid gap-2 border-t border-white/6 pt-2 sm:grid-cols-4 sm:items-end">
        <label className={label}>Its own image (empty = the flow's)<input value={t.image} onChange={(e) => set(i, { image: e.target.value })} placeholder={image} className={`${field} font-mono`} /></label>
        <label className={label}>Its own server<select value={t.serverId} onChange={(e) => set(i, { serverId: e.target.value })} className={field}><option value="">The flow's server</option>{data.servers.filter((x) => x.id !== serverId).map((x) => <option key={x.id} value={x.id}>{x.name}{x.online ? "" : " (offline)"}</option>)}</select></label>
        <label className={label}>Runs when<select value={t.runWhen} onChange={(e) => set(i, { runWhen: e.target.value as TaskDraft["runWhen"] })} className={field}><option value="">Its upstream tasks all succeeded</option><option value="all_done">They finished, whatever happened (clean-up)</option><option value="any_failed">Only when one of them failed</option></select></label>
        <div>
          <label className="flex items-center gap-2 text-[12px] text-zinc-400"><input type="checkbox" checked={t.waits} onChange={(e) => set(i, { waits: e.target.checked, ...(e.target.checked ? { retries: "0" } : {}) })} />Waits for data (the command is a check)</label>
          {t.waits && <div className="mt-1 grid grid-cols-2 gap-2">
            <label className={label}>Check every (s)<input inputMode="numeric" value={t.waitEvery} onChange={(e) => set(i, { waitEvery: e.target.value })} className={field} /></label>
            <label className={label}>For up to (min)<input inputMode="numeric" value={t.waitMinutes} onChange={(e) => set(i, { waitMinutes: e.target.value })} className={field} /></label>
          </div>}
        </div>
        {t.waits && <p className="text-[11px] text-zinc-500 sm:col-span-4">V19 runs the command again until it exits 0 (for example <span className="font-mono">test -f /data/in.csv</span>). Any other exit means "not yet", not a failure; the task fails only when the time runs out.</p>}
      </div>}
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
