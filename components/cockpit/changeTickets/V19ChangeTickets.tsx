"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import {
  fromLocalInput, groupTickets, nextStep, phaseLabel, RISK_LABEL, shortTime, ticketError, ticketTrack, timeCue, toLocalInput, trackSummary, windowText,
  type SlotData, type TicketList, type TicketPreview, type TicketRow, type TrackStep,
} from "@/lib/changeTickets/v19/ticketPresentation";

const TRACK_TONE: Record<TrackStep["state"], string> = { done: "bg-zinc-300", current: "bg-sky-400", todo: "bg-white/10", stopped: "bg-red-400", warn: "bg-amber-300" };
const REFRESH_MS = 30_000;

function useNow(ms: number): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const t = window.setInterval(() => setNow(Date.now()), ms); return () => window.clearInterval(t); }, [ms]);
  return now;
}

function TicketTrack({ track }: { track: TrackStep[] }) {
  const words = trackSummary(track);
  return (
    <span className="cockpit-ticket-track inline-flex items-center gap-[3px]" title={words}>
      {track.map((s) => <span key={s.id} aria-hidden className={`h-1 w-4 rounded-full ${TRACK_TONE[s.state]}`} />)}
      <span className="sr-only">{words}</span>
    </span>
  );
}
const RISK_DOT: Record<string, string> = { low: "bg-emerald-400", medium: "bg-sky-400", high: "bg-red-400" };
const field = "mt-1 block w-full rounded-md border border-white/10 bg-black px-2 py-1 text-sm text-zinc-100";

async function call<T>(method: "GET" | "POST", url: string, body?: unknown): Promise<{ ok: true; data: T } | { ok: false; error?: string }> {
  const res = await fetch(url, { method, headers: body ? { "Content-Type": "application/json" } : undefined, body: body ? JSON.stringify(body) : undefined, cache: "no-store" }).catch(() => null);
  const json = res ? await res.json().catch(() => null) as { ok?: boolean; data?: T; error?: string } | null : null;
  return json?.ok ? { ok: true, data: json.data as T } : { ok: false, error: json?.error };
}

/** V19's own change tickets on the cockpit Tickets page: raise, approve, reject, withdraw, follow to closure. */
export function V19ChangeTickets({ prefill, focusKey }: { prefill?: { environmentId?: string; start?: string } | null; focusKey?: string | null }) {
  const [list, setList] = useState<TicketList | null>(null);
  const [error, setError] = useState<string>();
  const [open, setOpen] = useState(Boolean(prefill));
  const [expanded, setExpanded] = useState<string | null>(focusKey ?? null);
  const [flash, setFlash] = useState<string>();
  const [readAt, setReadAt] = useState(0);
  const now = useNow(15_000);
  const load = useCallback(async () => {
    const r = await call<TicketList>("GET", "/api/control/change-tickets");
    if (r.ok) { setList(r.data); setError(undefined); setReadAt(Date.now()); } else setError(ticketError(r.error, "Change tickets couldn't be read. Reload to try again."));
  }, []);
  // Fresh on open, every 30 seconds while the tab is visible, and when you come back to it.
  useEffect(() => {
    void load();
    const t = window.setInterval(() => { if (document.visibilityState === "visible") void load(); }, REFRESH_MS);
    const onShow = () => { if (document.visibilityState === "visible") void load(); };
    document.addEventListener("visibilitychange", onShow);
    return () => { window.clearInterval(t); document.removeEventListener("visibilitychange", onShow); };
  }, [load]);
  useEffect(() => { if (!flash) return; const t = window.setTimeout(() => setFlash(undefined), 6000); return () => window.clearTimeout(t); }, [flash]);
  const lanes = list ? groupTickets(list.tickets) : [];
  const firstDecision = lanes.find((l) => l.lane === "needs_you")?.tickets[0]?.id;

  return (
    <section aria-labelledby="v19-change-tickets" className="mt-8">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="v19-change-tickets" className="text-lg font-semibold text-zinc-100">Change tickets{list && list.needsYou > 0 && <span className="ml-2 text-sm font-normal text-zinc-400">{list.needsYou} need{list.needsYou === 1 ? "s" : ""} your decision</span>}</h2>
        {!open && <button type="button" className="cockpit-btn" onClick={() => setOpen(true)} disabled={!list}>New change ticket</button>}
      </div>
      <p className="mt-1 max-w-2xl text-sm text-zinc-400">V19&apos;s own change requests.{readAt > 0 && <span className="text-zinc-500"> Up to date {now - readAt < 60_000 ? "just now" : `${Math.round((now - readAt) / 60_000)} min ago`}.</span>}</p>
      <details className="cockpit-how"><summary>How it works</summary><p>Each one names an environment and a window, is approved here by someone other than you, can be required for every deploy under Governance, and closes itself from what the deploy did. They sit beside Jira and ServiceNow, not instead of them. Each one is booked on the deploy calendar (desktop Deployments → Calendar, rules under <Link href="/control/governance?tab=calendar" className="underline underline-offset-2">Governance → Deploy calendar</Link>). In the desktop app, Deploy under it opens Deploy with the ticket filled in once the window opens.</p></details>
      {error && <div role="alert" className="cockpit-notice mt-3"><p>{error}</p><button type="button" className="cockpit-btn cockpit-btn-sm" onClick={() => void load()}>Try again</button></div>}
      {flash && <p role="status" className="mt-3 text-sm text-zinc-200">{flash}</p>}
      {open && list && <NewTicketForm list={list} prefill={prefill ?? null} onDone={(key) => { setOpen(false); if (key) { void load(); setExpanded(key); } }} />}
      {list && (list.tickets.length === 0
        ? <p className="cockpit-empty-line mt-4">No change tickets yet. Raise one for the next change to production.</p>
        : lanes.map((lane) => {
          const items = <ul aria-label={lane.title} className="mt-2 divide-y divide-white/[0.06] rounded-lg border border-white/10">
            {lane.tickets.map((t) => <TicketItem key={t.id} t={t} me={list.me} now={now} lead={!open && t.id === firstDecision} expanded={expanded === t.key} onToggle={() => setExpanded(expanded === t.key ? null : t.key)} onChanged={async (msg) => { setFlash(msg); await load(); }} />)}
          </ul>;
          return lane.lane === "done" && !lane.tickets.some((t) => t.key === focusKey)
            ? <details key={lane.lane} className="cockpit-ticket-lane mt-6"><summary className="text-sm font-medium text-zinc-400">{lane.title} <span className="text-zinc-500">{lane.tickets.length}</span></summary>{items}</details>
            : <div key={lane.lane} className="cockpit-ticket-lane mt-6"><h3 className="text-sm font-medium text-zinc-300">{lane.title} <span className="text-zinc-500">{lane.tickets.length}</span></h3>{items}</div>;
        }))}
    </section>
  );
}

function TicketItem({ t, me, now, lead, expanded, onToggle, onChanged }: { t: TicketRow; me: string; now: number; lead: boolean; expanded: boolean; onToggle: () => void; onChanged: (message: string) => Promise<void> }) {
  const phase = phaseLabel(t);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  async function act(action: "approve" | "reject" | "cancel") {
    setBusy(true); setError(undefined);
    const r = await call<{ state?: string }>("POST", "/api/control/change-tickets", { action, id: t.id, note: note || undefined });
    setBusy(false);
    if (!r.ok) { setError(ticketError(r.error, "That didn't save. Try again.")); return; }
    setNote("");
    await onChanged(action === "cancel" ? `Withdrew ${t.key}; its slot on the deploy calendar is freed.`
      : action === "reject" ? `Rejected ${t.key}. ${t.requestedBy.name} sees your note.`
      : r.data.state === "approved" ? `Approved ${t.key}. It can be deployed in its window.` : `Approved ${t.key}. It needs one more approver.`);
  }
  const closure = t.progress.closure;
  const step = nextStep(t, me);
  return (
    <li id={`ticket-${t.key}`} className="p-4 text-sm">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <button type="button" onClick={onToggle} aria-expanded={expanded} className="cockpit-ticket-row min-w-0 flex-1 text-left">
          <p className="text-zinc-100"><span className="mr-2 font-mono text-xs text-zinc-400">{t.key}</span>{t.title}</p>
          <p className="cockpit-ticket-meta mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-zinc-400">
            <span>{t.environmentName}</span>
            <span title={windowText(t.windowStart, t.windowEnd)}>{timeCue(t, now)}</span>
            <span className="inline-flex items-center gap-1.5"><span aria-hidden className={`h-1.5 w-1.5 rounded-full ${RISK_DOT[t.risk] ?? "bg-zinc-500"}`} />{RISK_LABEL[t.risk] ?? t.risk}</span>
            <span className="inline-flex items-center gap-2"><TicketTrack track={ticketTrack(t)} /><span className={phase.tone === "red" ? "text-red-300" : undefined}>{phase.text}</span></span>
          </p>
        </button>
        <div className="cockpit-ticket-actions flex flex-wrap items-center gap-2">
          {t.canDecide && <button type="button" className={`cockpit-btn ${lead ? "cockpit-btn-primary " : ""}cockpit-btn-sm`} disabled={busy} onClick={() => void act("approve")}>Approve</button>}
          {t.canDecide && <button type="button" className="cockpit-btn cockpit-btn-sm" disabled={busy} onClick={() => { if (!note.trim()) { setError("Write why below, then reject."); if (!expanded) onToggle(); return; } void act("reject"); }}>Reject</button>}
          {t.canCancel && <button type="button" className="cockpit-btn cockpit-btn-sm" disabled={busy} onClick={() => void act("cancel")}>Withdraw</button>}
        </div>
      </div>
      {step && <p className="mt-1 text-xs text-zinc-300">{step}</p>}
      {error && <p role="alert" className="mt-2 text-xs text-red-300">{error}</p>}
      {expanded && <div className="cockpit-ticket-detail mt-4 grid gap-4 text-xs text-zinc-400 md:grid-cols-2">
        <div className="space-y-2">
          <p><span className="text-zinc-500">Raised by</span> {t.requestedBy.name} · {shortTime(t.createdAt)}</p>
          <p><span className="text-zinc-500">Window</span> {windowText(t.windowStart, t.windowEnd)}</p>
          {t.repositoryFullName && <p><span className="text-zinc-500">Repository</span> <span className="font-mono">{t.repositoryFullName}</span>{t.commitSha && <> at <span className="font-mono">{t.commitSha.slice(0, 12)}</span></>}</p>}
          {!t.commitSha && <p>Any commit may be deployed under it.</p>}
          {t.summary && <p className="whitespace-pre-wrap text-zinc-300">{t.summary}</p>}
          {t.testPlan && <p className="whitespace-pre-wrap"><span className="text-zinc-500">How it&apos;s checked</span><br />{t.testPlan}</p>}
          {t.rollbackPlan && <p className="whitespace-pre-wrap"><span className="text-zinc-500">Rollback</span><br />{t.rollbackPlan}</p>}
        </div>
        <div className="space-y-2">
          <p className="text-zinc-500">Why {RISK_LABEL[t.risk]?.toLowerCase() ?? t.risk}</p>
          {t.riskReasons.length ? <ul className="list-disc space-y-1 pl-4">{t.riskReasons.map((r) => <li key={r}>{r}</li>)}</ul> : <p>Nothing raised the risk.</p>}
          <p className="text-zinc-500">Approvals ({t.approvals.length} of {t.requiredApprovals})</p>
          {t.approvals.length ? <ul className="space-y-1">{t.approvals.map((a) => <li key={a.userId}>{a.name}, {shortTime(a.at)}{a.note ? `: ${a.note}` : ""}</li>)}</ul> : <p>None yet. The environment&apos;s approvers decide; the person who raised it can&apos;t.</p>}
          {t.decisionNote && <p><span className="text-zinc-500">{t.state === "rejected" ? "Rejected by" : "Note from"} {t.decidedBy}</span>: {t.decisionNote}</p>}
          {closure && <p><span className="text-zinc-500">Closed {shortTime(closure.closedAt)}</span>: {closure.summary}{closure.deploymentId && <> <Link className="underline underline-offset-2" href="/control/runs">See it in Runs</Link></>}</p>}
        </div>
        {(t.canDecide || t.canCancel) && <label className="block md:col-span-2">Note {t.canDecide ? "(needed to reject)" : "(optional)"}<textarea value={note} onChange={(e) => setNote(e.target.value)} maxLength={1000} rows={2} className={field} /></label>}
      </div>}
    </li>
  );
}

function NewTicketForm({ list, prefill, onDone }: { list: TicketList; prefill: { environmentId?: string; start?: string } | null; onDone: (key: string | null) => void }) {
  const soon = new Date(Date.now() + 60 * 60_000);
  soon.setMinutes(0, 0, 0);
  const startAt = prefill?.start && Date.parse(prefill.start) > Date.now() ? prefill.start : soon.toISOString();
  const envId = list.environments.some((e) => e.id === prefill?.environmentId) ? prefill!.environmentId! : list.environments.find((e) => e.production)?.id ?? list.environments[0]?.id ?? "";
  const [f, setF] = useState({ title: "", environmentId: envId, start: toLocalInput(startAt), minutes: 60, repositoryFullName: "", commitSha: "", summary: "", testPlan: "", rollbackPlan: "" });
  const [slotRead, setSlotRead] = useState<{ key: string; data: SlotData | null; error?: string } | null>(null);
  const [previewRead, setPreviewRead] = useState<{ key: string; data: TicketPreview | null; note?: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [result, setResult] = useState<{ key: string; risk: string; riskReasons: string[] } | null>(null);
  const set = (patch: Partial<typeof f>) => setF((v) => ({ ...v, ...patch }));
  const startIso = fromLocalInput(f.start);
  const endIso = startIso ? new Date(Date.parse(startIso) + f.minutes * 60_000).toISOString() : null;
  // Each answer is kept with the inputs it was worked out for, so nothing stale is ever shown.
  const slotKey = f.environmentId ? `${f.environmentId}|${f.minutes}` : null;
  const slots = slotRead?.key === slotKey ? slotRead.data : null;
  const slotError = slotRead?.key === slotKey ? slotRead.error : undefined;
  const previewKey = f.environmentId && startIso && endIso ? JSON.stringify([f.environmentId, startIso, endIso, f.commitSha, f.rollbackPlan]) : null;
  const preview = previewRead?.key === previewKey ? previewRead.data : null;
  const previewNote = previewRead?.key === previewKey ? previewRead.note : undefined;
  // Free slots show as soon as the form opens and again when the environment or length changes.
  useEffect(() => {
    if (!slotKey) return;
    let live = true;
    void call<SlotData>("GET", `/api/control/change-tickets?slots=1&environmentId=${encodeURIComponent(f.environmentId)}&minutes=${f.minutes}&days=14`).then((r) => {
      if (live) setSlotRead(r.ok ? { key: slotKey, data: r.data } : { key: slotKey, data: null, error: ticketError(r.error, "Free slots couldn't be worked out.") });
    });
    return () => { live = false; };
  }, [slotKey, f.environmentId, f.minutes]);
  // The risk V19 would give it, worked out on the server as you type. Nothing is saved.
  useEffect(() => {
    if (!previewKey || !startIso || !endIso) return;
    let live = true;
    const t = window.setTimeout(() => {
      void call<TicketPreview | { incomplete: string }>("POST", "/api/control/change-tickets", { action: "preview", environmentId: f.environmentId, windowStart: startIso, windowEnd: endIso, commitSha: f.commitSha || undefined, rollbackPlan: f.rollbackPlan || undefined }).then((r) => {
        if (!live) return;
        if (!r.ok) setPreviewRead({ key: previewKey, data: null });
        else if ("incomplete" in r.data) setPreviewRead({ key: previewKey, data: null, note: ticketError(r.data.incomplete, "") });
        else setPreviewRead({ key: previewKey, data: r.data });
      });
    }, 350);
    return () => { live = false; window.clearTimeout(t); };
  }, [previewKey, f.environmentId, startIso, endIso, f.commitSha, f.rollbackPlan]);
  async function submit(event: React.FormEvent) {
    event.preventDefault();
    const windowStart = fromLocalInput(f.start);
    if (!windowStart) { setError("Set when the window starts."); return; }
    setBusy(true); setError(undefined);
    const r = await call<{ key: string; risk: string; riskReasons: string[] }>("POST", "/api/control/change-tickets", {
      action: "create", title: f.title, environmentId: f.environmentId, windowStart, windowEnd: new Date(Date.parse(windowStart) + f.minutes * 60_000).toISOString(),
      repositoryFullName: f.repositoryFullName || undefined, commitSha: f.commitSha || undefined, summary: f.summary || undefined, testPlan: f.testPlan || undefined, rollbackPlan: f.rollbackPlan || undefined,
    });
    setBusy(false);
    if (!r.ok) { setError(ticketError(r.error, "The ticket couldn't be saved. Try again.")); return; }
    setResult(r.data);
  }
  if (!list.environments.length) return <p className="cockpit-empty-line mt-4">Add an environment under Governance first; every change ticket names one.</p>;
  if (result) return (
    <div className="mt-4 rounded-lg border border-white/10 p-4 text-sm">
      <p className="text-zinc-100">Raised <span className="font-mono">{result.key}</span>, {RISK_LABEL[result.risk]?.toLowerCase()}. It now waits for an approver.</p>
      {result.riskReasons.length > 0 && <ul className="mt-2 list-disc space-y-1 pl-4 text-xs text-zinc-400">{result.riskReasons.map((r) => <li key={r}>{r}</li>)}</ul>}
      <p className="mt-2 text-xs text-zinc-400">Deploy under it by entering <span className="font-mono">{result.key}</span> as the change ticket when its window is open.</p>
      <button type="button" className="cockpit-btn cockpit-btn-sm mt-3" onClick={() => onDone(result.key)}>Done</button>
    </div>
  );
  return (
    <form onSubmit={(e) => void submit(e)} className="mt-4 grid gap-4 rounded-lg border border-white/10 p-4 text-xs text-zinc-400 lg:grid-cols-[minmax(0,1fr)_280px]" aria-label="New change ticket">
      <div className="space-y-4">
      <div className="grid gap-4 md:grid-cols-2">
        <label className="block md:col-span-2">What changes<input required maxLength={160} value={f.title} onChange={(e) => set({ title: e.target.value })} placeholder="Ship the checkout fix to production" className={field} /></label>
        <label className="block">Environment<select value={f.environmentId} onChange={(e) => set({ environmentId: e.target.value })} className={field}>{list.environments.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}</select></label>
        <div className="grid grid-cols-[1fr_auto] gap-2">
          <label className="block">Window starts<input type="datetime-local" required value={f.start} onChange={(e) => set({ start: e.target.value })} className={field} /></label>
          <label className="block">Length<select value={f.minutes} onChange={(e) => set({ minutes: Number(e.target.value) })} className={field}>{[30, 60, 120, 240, 480].map((m) => <option key={m} value={m}>{m < 60 ? `${m} min` : `${m / 60} h`}</option>)}</select></label>
        </div>
        <div className="md:col-span-2" aria-live="polite">
          <p>Free slots, inside the environment&apos;s change windows, outside freezes and clear of other booked changes{slots && slots.historyDeploys > 0 ? `; the quietest hour is judged from ${slots.historyDeploys} deploys here in 90 days` : ""}.</p>
          {!slots && !slotError && <p className="mt-2 text-zinc-500">Finding free slots…</p>}
          {slotError && <p className="mt-2">{slotError}</p>}
          {slots && (slots.ruleUnreadable ? <p className="mt-2">This environment&apos;s change window rule can&apos;t be read. Ask an owner to set it again under Governance.</p>
            : slots.slots.length === 0 && !slots.quietest ? <p className="mt-2">No free slot of that length in the next 14 days.</p>
            : <div className="mt-2 flex flex-wrap gap-2">
              {[...(slots.quietest ? [{ ...slots.quietest, quiet: true }] : []), ...slots.slots.map((s) => ({ ...s, quiet: false }))].slice(0, 6).map((s) => {
                const picked = toLocalInput(s.start) === f.start;
                return <button key={`${s.start}${s.quiet}`} type="button" aria-pressed={picked} title={s.failureNote ?? undefined} className={`cockpit-btn cockpit-btn-sm${picked ? " cockpit-btn-primary" : ""}`} onClick={() => set({ start: toLocalInput(s.start) })}>
                  {shortTime(s.start)}{s.quiet ? " · fewest failures at this hour" : ""}
                </button>;
              })}
            </div>)}
        </div>
        <label className="block">Repository (optional)<input value={f.repositoryFullName} onChange={(e) => set({ repositoryFullName: e.target.value })} placeholder="acme/web" className={`${field} font-mono`} /></label>
        <label className="block">Commit (optional, locks the ticket to it)<input value={f.commitSha} onChange={(e) => set({ commitSha: e.target.value })} placeholder="3f9c2ab" className={`${field} font-mono`} /></label>
        <label className="block md:col-span-2">Why and what it affects (optional)<textarea rows={2} maxLength={4000} value={f.summary} onChange={(e) => set({ summary: e.target.value })} className={field} /></label>
        <label className="block">How you&apos;ll check it worked<textarea rows={2} maxLength={4000} value={f.testPlan} onChange={(e) => set({ testPlan: e.target.value })} className={field} /></label>
        <label className="block">How you&apos;ll roll it back<textarea rows={2} maxLength={4000} value={f.rollbackPlan} onChange={(e) => set({ rollbackPlan: e.target.value })} className={field} /></label>
      </div>
      {error && <p role="alert" className="text-red-300">{error}</p>}
      <div className="flex gap-2">
        <button type="submit" className="cockpit-btn cockpit-btn-primary cockpit-btn-sm" disabled={busy}>Raise change ticket</button>
        <button type="button" className="cockpit-btn cockpit-btn-sm" onClick={() => onDone(null)}>Cancel</button>
      </div>
      </div>
      <aside aria-label="Risk as typed" aria-live="polite" className="cockpit-ticket-detail space-y-2 self-start">
        <p className="text-[11px] uppercase tracking-wide text-zinc-500">Risk as typed</p>
        {!preview ? <p>{previewNote || "Pick an environment and a window to see the risk."}</p> : <>
          <p className="inline-flex items-center gap-2 text-sm text-zinc-100"><span aria-hidden className={`h-2 w-2 rounded-full ${RISK_DOT[preview.risk] ?? "bg-zinc-500"}`} />{RISK_LABEL[preview.risk] ?? preview.risk}</p>
          <p>Needs {preview.requiredApprovals} approver{preview.requiredApprovals === 1 ? "" : "s"} other than you.</p>
          {preview.riskReasons.length > 0 ? <ul className="list-disc space-y-1 pl-4">{preview.riskReasons.map((r) => <li key={r}>{r}</li>)}</ul> : <p>Nothing raises the risk.</p>}
          {preview.conflicts.overlapping.length > 0 && <p>Same time as {preview.conflicts.overlapping.join(", ")}.</p>}
        </>}
        <p className="text-zinc-500">From the environment, freezes, change windows, other bookings, recent failed deploys and whether there&apos;s a rollback plan. High risk needs two approvers.</p>
      </aside>
    </form>
  );
}
