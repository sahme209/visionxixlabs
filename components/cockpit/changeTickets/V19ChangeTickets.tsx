"use client";

import { metricsLine } from "@/lib/changeTickets/v19/changeMetrics";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import {
  fromLocalInput, groupTickets, nextStep, phaseLabel, emergencySummary, needsYouText, previewHeadline, reviewCue, RISK_LABEL, shortTime, ticketError, ticketTrack, timeCue, toLocalInput, trackSummary, rescheduleHeadline, rescheduledText, typeBadge, windowText,
  type ReschedulePreview, type SlotData, type StandardChangeRow, type TicketList, type TicketPreview, type TicketRow, type TrackStep,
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

/**
 * V19's own change tickets on the cockpit Tickets page: raise, approve, reject, withdraw, follow to closure.
 * Round 3: normal, standard (pre-approved) and emergency changes; owners and admins set up standard
 * changes here, and an emergency's review is written here or in the desktop app.
 */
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
  const needsYou = list ? needsYouText(list.needsYou) : null;
  const emergencies = list ? emergencySummary(list.tickets, now) : null;
  const record = list?.metrics ? metricsLine(list.metrics) : null;

  return (
    <section aria-labelledby="v19-change-tickets" className="mt-8">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="v19-change-tickets" className="text-lg font-semibold text-zinc-100">Change tickets{needsYou && <span className="ml-2 text-sm font-normal text-zinc-400">{needsYou}</span>}</h2>
        {!open && <button type="button" className="cockpit-btn" onClick={() => setOpen(true)} disabled={!list}>New change ticket</button>}
      </div>
      <p className="mt-1 max-w-2xl text-sm text-zinc-400">V19&apos;s own change requests.{readAt > 0 && <span className="text-zinc-500"> Up to date {now - readAt < 60_000 ? "just now" : `${Math.round((now - readAt) / 60_000)} min ago`}.</span>}</p>
      {emergencies && <p className={`mt-1 text-sm ${emergencies.overdue ? "text-red-300" : "text-zinc-400"}`}>{emergencies.text}</p>}
      {record && <p className={`mt-1 text-sm ${record.tone === "red" ? "text-red-300" : "text-zinc-400"}`}>{record.text}</p>}
      <details className="cockpit-how"><summary>How it works</summary><p>Each one names an environment and a window, is approved here by someone other than you, can be required for every deploy under Governance, and closes itself from what the deploy did. They sit beside Jira and ServiceNow, not instead of them. Each one is booked on the deploy calendar (desktop Deployments → Calendar, rules under <Link href="/control/governance?tab=calendar" className="underline underline-offset-2">Governance → Deploy calendar</Link>). In the desktop app, Deploy under it opens Deploy with the ticket filled in once the window opens. A standard change that two owners or admins agreed once is approved as soon as a fitting ticket is raised. An emergency needs one approver and a review after it goes out; a freeze still stops it, and <Link href="/docs/break-glass" className="underline underline-offset-2">break-glass</Link> stays the way past one.</p></details>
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
      {list?.isAdmin && <StandardChanges list={list} onChanged={async (msg) => { setFlash(msg); await load(); }} />}
    </section>
  );
}

/** Owners and admins: routine changes agreed once, so fitting tickets don't wait for an approver. */
function StandardChanges({ list, onChanged }: { list: TicketList; onChanged: (message: string) => Promise<void> }) {
  const rows = list.standardChanges ?? [];
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string>();
  const [f, setF] = useState({ name: "", environmentId: list.environments[0]?.id ?? "", repositoryFullName: "", maxMinutes: 60, description: "", rollbackPlan: "" });
  async function post(body: Record<string, unknown>, message: string) {
    setBusy(String(body.id ?? "new")); setError(undefined);
    const r = await call<{ state: string }>("POST", "/api/control/change-tickets", body);
    setBusy(null);
    if (!r.ok) { setError(ticketError(r.error, "That didn't save. Try again.")); return false; }
    await onChanged(message);
    return true;
  }
  const waiting = rows.filter((r) => r.canApprove).length;
  return (
    <section aria-labelledby="v19-standard-changes" className="cockpit-standard-changes mt-10">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 id="v19-standard-changes" className="text-base font-semibold text-zinc-100">Standard changes{waiting > 0 && <span className="ml-2 text-sm font-normal text-zinc-400">{waiting} waiting for you</span>}</h3>
        {!open && <button type="button" className="cockpit-btn cockpit-btn-sm" onClick={() => setOpen(true)}>Propose a standard change</button>}
      </div>
      <p className="mt-1 max-w-2xl text-sm text-zinc-400">Routine changes you agree once, like rotating a certificate. A second owner or admin approves it; after that, a ticket that fits it (same environment and repository, no longer than allowed, no freeze, closed window or overlap) is approved as soon as it is raised. Anything that doesn&apos;t fit goes for normal approval, with the reasons shown.</p>
      {error && <p role="alert" className="mt-2 text-xs text-red-300">{error}</p>}
      {open && <form aria-label="Propose a standard change" className="mt-3 grid gap-3 rounded-lg border border-white/10 p-4 text-xs text-zinc-400 md:grid-cols-2" onSubmit={(e) => { e.preventDefault(); void post({ action: "standard_propose", ...f, repositoryFullName: f.repositoryFullName || undefined }, `Proposed "${f.name}". Another owner or admin approves it before it takes effect.`).then((ok) => { if (ok) setOpen(false); }); }}>
        <label className="block md:col-span-2">Name<input required maxLength={80} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="Rotate the edge TLS certificate" className={field} /></label>
        <label className="block">Environment<select value={f.environmentId} onChange={(e) => setF({ ...f, environmentId: e.target.value })} className={field}>{list.environments.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}</select></label>
        <label className="block">Longest window<select value={f.maxMinutes} onChange={(e) => setF({ ...f, maxMinutes: Number(e.target.value) })} className={field}>{[15, 30, 60, 120, 240].map((m) => <option key={m} value={m}>{m < 60 ? `${m} min` : `${m / 60} h`}</option>)}</select></label>
        <label className="block">Only this repository (optional)<input value={f.repositoryFullName} onChange={(e) => setF({ ...f, repositoryFullName: e.target.value })} placeholder="acme/edge" className={`${field} font-mono`} /></label>
        <label className="block">What it covers (optional)<input maxLength={4000} value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} className={field} /></label>
        <label className="block md:col-span-2">Rollback plan every ticket from it starts with<textarea rows={2} maxLength={4000} value={f.rollbackPlan} onChange={(e) => setF({ ...f, rollbackPlan: e.target.value })} className={field} /></label>
        <div className="flex gap-2 md:col-span-2"><button type="submit" className="cockpit-btn cockpit-btn-primary cockpit-btn-sm" disabled={busy !== null}>Propose</button><button type="button" className="cockpit-btn cockpit-btn-sm" onClick={() => setOpen(false)}>Cancel</button></div>
      </form>}
      {rows.length === 0 ? !open && <p className="cockpit-empty-line mt-3">None yet.</p> : (
        <ul aria-label="Standard changes" className="mt-3 divide-y divide-white/[0.06] rounded-lg border border-white/10">
          {rows.map((r: StandardChangeRow) => (
            <li key={r.id} data-state={r.state} className="flex flex-wrap items-start justify-between gap-3 p-4 text-sm">
              <div className="min-w-0">
                <p className={r.state === "retired" ? "text-zinc-500 line-through" : "text-zinc-100"}>{r.name}</p>
                <p className="mt-1 text-xs text-zinc-400">{r.environmentName}, up to {r.maxMinutes} min{r.repositoryFullName ? `, ${r.repositoryFullName} only` : ""} · {r.state === "proposed" ? `Proposed by ${r.proposedBy}, waiting for a second owner or admin` : r.state === "active" ? `In use. Proposed by ${r.proposedBy}, approved by ${r.approvedBy}` : "Retired"}</p>
                {r.description && <p className="mt-1 text-xs text-zinc-400">{r.description}</p>}
              </div>
              <div className="flex gap-2">
                {r.canApprove && <button type="button" className="cockpit-btn cockpit-btn-primary cockpit-btn-sm" disabled={busy !== null} onClick={() => void post({ action: "standard_approve", id: r.id }, `Approved "${r.name}". Tickets that fit it are now approved when raised.`)}>Approve</button>}
                {r.canRetire && <button type="button" className="cockpit-btn cockpit-btn-sm" disabled={busy !== null} onClick={() => void post({ action: "standard_retire", id: r.id }, `Retired "${r.name}". Tickets already raised from it keep their approval.`)}>Retire</button>}
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function TicketItem({ t, me, now, lead, expanded, onToggle, onChanged }: { t: TicketRow; me: string; now: number; lead: boolean; expanded: boolean; onToggle: () => void; onChanged: (message: string) => Promise<void> }) {
  const phase = phaseLabel(t);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  async function act(action: "approve" | "reject" | "cancel" | "review") {
    if (action === "review" && !note.trim()) { setError("Write what happened and what should change, then save the review."); if (!expanded) onToggle(); return; }
    setBusy(true); setError(undefined);
    const r = await call<{ state?: string }>("POST", "/api/control/change-tickets", { action, id: t.id, note: note || undefined });
    setBusy(false);
    if (!r.ok) { setError(ticketError(r.error, "That didn't save. Try again.")); return; }
    setNote("");
    await onChanged(action === "review" ? `Saved the review of ${t.key}.` : action === "cancel" ? `Withdrew ${t.key}; its slot on the deploy calendar is freed.`
      : action === "reject" ? `Rejected ${t.key}. ${t.requestedBy.name} sees your note.`
      : r.data.state === "approved" ? `Approved ${t.key}. It can be deployed in its window.` : `Approved ${t.key}. It needs one more approver.`);
  }
  const closure = t.progress.closure;
  const step = nextStep(t, me);
  const badge = typeBadge(t);
  const review = reviewCue(t, now);
  return (
    <li id={`ticket-${t.key}`} className="p-4 text-sm">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <button type="button" onClick={onToggle} aria-expanded={expanded} className="cockpit-ticket-row min-w-0 flex-1 text-left">
          <p className="text-zinc-100"><span className="mr-2 font-mono text-xs text-zinc-400">{t.key}</span>{t.title}{badge && <span data-type={t.changeType} className={`cockpit-ticket-type ml-2 rounded px-1.5 py-0.5 text-xs ${badge.tone === "red" ? "bg-red-500/15 text-red-200" : "bg-sky-500/15 text-sky-200"}`}>{badge.text}</span>}</p>
          <p className="cockpit-ticket-meta mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-zinc-400">
            <span>{t.environmentName}</span>
            <span title={windowText(t.windowStart, t.windowEnd)}>{timeCue(t, now)}</span>
            <span className="inline-flex items-center gap-1.5"><span aria-hidden className={`h-1.5 w-1.5 rounded-full ${RISK_DOT[t.risk] ?? "bg-zinc-500"}`} />{RISK_LABEL[t.risk] ?? t.risk}</span>
            <span className="inline-flex items-center gap-2"><TicketTrack track={ticketTrack(t)} /><span className={phase.tone === "red" ? "text-red-300" : undefined}>{phase.text}</span></span>
            {review && <span className={review.overdue ? "text-red-300" : undefined}>{review.text}</span>}
          </p>
        </button>
        <div className="cockpit-ticket-actions flex flex-wrap items-center gap-2">
          {t.canReview && <button type="button" className={`cockpit-btn ${lead ? "cockpit-btn-primary " : ""}cockpit-btn-sm`} disabled={busy} onClick={() => (expanded ? void act("review") : onToggle())}>{expanded ? "Save review" : "Write review"}</button>}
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
          {t.emergencyReason && <p className="whitespace-pre-wrap text-zinc-300"><span className="text-zinc-500">Why it couldn&apos;t wait</span><br />{t.emergencyReason}</p>}
          {t.standardChange && <p><span className="text-zinc-500">Standard change</span> {t.standardChange.name}</p>}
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
          {t.review && <p className="whitespace-pre-wrap"><span className="text-zinc-500">Review by {t.review.name}, {shortTime(t.review.at)}</span>: {t.review.note}</p>}
        </div>
        {t.canReschedule && <div className="md:col-span-2"><MoveWindow t={t} onMoved={onChanged} /></div>}
        {(t.canDecide || t.canCancel || t.canReview) && <label className="block md:col-span-2">{t.canReview ? "Review: what happened, and what should change so it doesn't need an emergency next time" : `Note ${t.canDecide ? "(needed to reject)" : "(optional)"}`}<textarea value={note} onChange={(e) => setNote(e.target.value)} maxLength={1000} rows={2} className={field} /></label>}
      </div>}
    </li>
  );
}

/**
 * Move a ticket's window instead of withdrawing it and raising it again. What the move does to its
 * approval is said before the person presses Move, worked out on the server (nothing saved until then).
 */
function MoveWindow({ t, onMoved }: { t: TicketRow; onMoved: (message: string) => Promise<void> }) {
  const [open, setOpen] = useState(false);
  const [start, setStart] = useState(() => toLocalInput(t.windowStart));
  const [minutes, setMinutes] = useState(() => Math.max(15, Math.round((Date.parse(t.windowEnd) - Date.parse(t.windowStart)) / 60_000)));
  const [slotRead, setSlotRead] = useState<{ key: string; data: SlotData | null }>();
  const [read, setRead] = useState<{ key: string; data: ReschedulePreview | null; note?: string }>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const post = (body: Record<string, unknown>) => call<ReschedulePreview>("POST", "/api/control/change-tickets", body);
  const windowStart = fromLocalInput(start);
  const windowEnd = windowStart ? new Date(Date.parse(windowStart) + minutes * 60_000).toISOString() : null;
  const same = windowStart === t.windowStart && windowEnd === t.windowEnd;
  const slotKey = `${t.environmentId}|${minutes}`;
  const key = open && windowStart && windowEnd && !same ? `${windowStart}|${windowEnd}` : null;
  const slots = slotRead?.key === slotKey ? slotRead.data : null;
  const preview = read?.key === key ? read.data : null;
  const note = read?.key === key ? read.note : undefined;
  useEffect(() => {
    if (!open) return;
    let live = true;
    void call<SlotData>("GET", `/api/control/change-tickets?slots=1&environmentId=${encodeURIComponent(t.environmentId)}&minutes=${minutes}&days=14`).then((r) => { if (live) setSlotRead({ key: slotKey, data: r.ok ? r.data : null }); });
    return () => { live = false; };
  }, [open, slotKey, t.environmentId, minutes]);
  useEffect(() => {
    if (!key || !windowStart || !windowEnd) return;
    let live = true;
    const timer = setTimeout(() => {
      void post({ action: "reschedule", preview: true, id: t.id, windowStart, windowEnd }).then((r) => {
        if (live) setRead(r.ok ? { key, data: r.data } : { key, data: null, note: ticketError(r.error, "That window couldn't be checked.") });
      });
    }, 300);
    return () => { live = false; clearTimeout(timer); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, t.id]);
  async function move() {
    if (!windowStart || !windowEnd) { setError("Set a start time."); return; }
    setBusy(true); setError(undefined);
    const r = await post({ action: "reschedule", id: t.id, windowStart, windowEnd });
    setBusy(false);
    if (!r.ok) { setError(ticketError(r.error, "The window didn't move. Try again.")); return; }
    setOpen(false);
    await onMoved(rescheduledText(t.key, r.data, windowStart, windowEnd));
  }
  if (!open) return <button type="button" className="cockpit-btn cockpit-btn-sm" onClick={() => setOpen(true)}>Move the window</button>;
  const chips = slots && !slots.ruleUnreadable ? slots.slots.slice(0, 4) : [];
  return (
    <div className="change-ticket-move space-y-2 rounded-md border border-white/10 p-3 md:col-span-2">
      <div className="flex flex-wrap items-end gap-3">
        <label className="block">New start<input type="datetime-local" value={start} onChange={(e) => setStart(e.target.value)} className={field} /></label>
        <label className="block">Length (minutes)<input type="number" min={15} max={4320} step={15} value={minutes} onChange={(e) => setMinutes(Math.max(15, Math.min(4320, Number(e.target.value) || 15)))} className={field} /></label>
        <button type="button" className="cockpit-btn cockpit-btn-primary cockpit-btn-sm" disabled={busy || same || !windowStart} onClick={() => void move()}>{busy ? "Moving…" : "Move"}</button>
        <button type="button" className="cockpit-btn cockpit-btn-sm" disabled={busy} onClick={() => { setOpen(false); setError(undefined); }}>Keep the window</button>
      </div>
      {chips.length > 0 && <div className="flex flex-wrap items-center gap-2"><span>Free:</span>{chips.map((s) => {
        const picked = toLocalInput(s.start) === start;
        return <button key={s.start} type="button" aria-pressed={picked} title={s.failureNote ?? undefined} className={picked ? "cockpit-btn cockpit-btn-primary cockpit-btn-sm" : "cockpit-btn cockpit-btn-sm"} onClick={() => setStart(toLocalInput(s.start))}>{shortTime(s.start)}</button>;
      })}</div>}
      <p aria-live="polite" className="text-zinc-300">{same ? "Pick a new start or length." : preview ? rescheduleHeadline(preview) : note ?? "Checking the new window…"}</p>
      {preview && !same && (preview.conflicts.outsideWindows || preview.conflicts.overlapping.length > 0) && <p>{preview.conflicts.outsideWindows ? "Part of it is outside this environment's change windows. " : ""}{preview.conflicts.overlapping.length > 0 ? `It overlaps ${preview.conflicts.overlapping.join(", ")}.` : ""}</p>}
      {error && <p role="alert" className="text-red-300">{error}</p>}
    </div>
  );
}

function NewTicketForm({ list, prefill, onDone }: { list: TicketList; prefill: { environmentId?: string; start?: string } | null; onDone: (key: string | null) => void }) {
  const soon = new Date(Date.now() + 60 * 60_000);
  soon.setMinutes(0, 0, 0);
  const startAt = prefill?.start && Date.parse(prefill.start) > Date.now() ? prefill.start : soon.toISOString();
  const envId = list.environments.some((e) => e.id === prefill?.environmentId) ? prefill!.environmentId! : list.environments.find((e) => e.production)?.id ?? list.environments[0]?.id ?? "";
  const [f, setF] = useState({ title: "", environmentId: envId, start: toLocalInput(startAt), minutes: 60, repositoryFullName: "", commitSha: "", summary: "", testPlan: "", rollbackPlan: "", changeType: "normal" as "normal" | "standard" | "emergency", standardChangeId: "", emergencyReason: "" });
  const standards = (list.standardChanges ?? []).filter((sc) => sc.state === "active");
  const standard = f.changeType === "standard" ? standards.find((sc) => sc.id === f.standardChangeId) ?? null : null;
  const lengths = [30, 60, 120, 240, 480].filter((m) => (f.changeType === "emergency" ? m <= 360 : standard ? m <= standard.maxMinutes : true));
  function chooseType(type: "normal" | "standard" | "emergency", standardChangeId = f.standardChangeId) {
    if (type === "standard") {
      const sc = standards.find((x) => x.id === standardChangeId) ?? standards[0];
      if (!sc) return;
      set({ changeType: "standard", standardChangeId: sc.id, environmentId: sc.environmentId, minutes: Math.min(f.minutes, [30, 60, 120, 240].filter((m) => m <= sc.maxMinutes).pop() ?? 30), repositoryFullName: f.repositoryFullName || sc.repositoryFullName || "" });
    } else if (type === "emergency") set({ changeType: "emergency", start: toLocalInput(new Date().toISOString()), minutes: Math.min(f.minutes, 240) });
    else set({ changeType: "normal" });
  }
  const [slotRead, setSlotRead] = useState<{ key: string; data: SlotData | null; error?: string } | null>(null);
  const [previewRead, setPreviewRead] = useState<{ key: string; data: TicketPreview | null; note?: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [result, setResult] = useState<{ key: string; risk: string; riskReasons: string[]; preApproved?: boolean; changeType?: string; standardMisfit?: string[] } | null>(null);
  const set = (patch: Partial<typeof f>) => setF((v) => ({ ...v, ...patch }));
  const startIso = fromLocalInput(f.start);
  const endIso = startIso ? new Date(Date.parse(startIso) + f.minutes * 60_000).toISOString() : null;
  // Each answer is kept with the inputs it was worked out for, so nothing stale is ever shown.
  const slotKey = f.environmentId ? `${f.environmentId}|${f.minutes}` : null;
  const slots = slotRead?.key === slotKey ? slotRead.data : null;
  const slotError = slotRead?.key === slotKey ? slotRead.error : undefined;
  const previewKey = f.environmentId && startIso && endIso ? JSON.stringify([f.environmentId, startIso, endIso, f.commitSha, f.rollbackPlan, f.repositoryFullName, f.changeType, f.standardChangeId]) : null;
  const typed = { changeType: f.changeType, standardChangeId: f.changeType === "standard" ? f.standardChangeId : undefined, emergencyReason: f.changeType === "emergency" ? f.emergencyReason : undefined };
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
      void call<TicketPreview | { incomplete: string }>("POST", "/api/control/change-tickets", { action: "preview", environmentId: f.environmentId, windowStart: startIso, windowEnd: endIso, commitSha: f.commitSha || undefined, rollbackPlan: f.rollbackPlan || undefined, repositoryFullName: f.repositoryFullName || undefined, ...typed }).then((r) => {
        if (!live) return;
        if (!r.ok) setPreviewRead({ key: previewKey, data: null });
        else if ("incomplete" in r.data) setPreviewRead({ key: previewKey, data: null, note: ticketError(r.data.incomplete, "") });
        else setPreviewRead({ key: previewKey, data: r.data });
      });
    }, 350);
    return () => { live = false; window.clearTimeout(t); };
    // `typed` is derived from f.changeType and f.standardChangeId, which previewKey already holds.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [previewKey, f.environmentId, startIso, endIso, f.commitSha, f.rollbackPlan, f.repositoryFullName]);
  async function submit(event: React.FormEvent) {
    event.preventDefault();
    const windowStart = fromLocalInput(f.start);
    if (!windowStart) { setError("Set when the window starts."); return; }
    if (f.changeType === "emergency" && !f.emergencyReason.trim()) { setError(ticketError("emergency_reason_required", "Say what is broken.")); return; }
    setBusy(true); setError(undefined);
    const r = await call<{ key: string; risk: string; riskReasons: string[]; preApproved?: boolean; changeType?: string; standardMisfit?: string[] }>("POST", "/api/control/change-tickets", {
      action: "create", title: f.title, environmentId: f.environmentId, windowStart, windowEnd: new Date(Date.parse(windowStart) + f.minutes * 60_000).toISOString(),
      repositoryFullName: f.repositoryFullName || undefined, commitSha: f.commitSha || undefined, summary: f.summary || undefined, testPlan: f.testPlan || undefined, rollbackPlan: f.rollbackPlan || undefined, ...typed,
    });
    setBusy(false);
    if (!r.ok) { setError(ticketError(r.error, "The ticket couldn't be saved. Try again.")); return; }
    setResult(r.data);
  }
  if (!list.environments.length) return <p className="cockpit-empty-line mt-4">Add an environment under Governance first; every change ticket names one.</p>;
  if (result) return (
    <div className="mt-4 rounded-lg border border-white/10 p-4 text-sm">
      <p className="text-zinc-100">Raised <span className="font-mono">{result.key}</span>, {RISK_LABEL[result.risk]?.toLowerCase()}. {result.preApproved ? "It is pre-approved as a standard change." : result.changeType === "emergency" ? "It waits for one approver." : "It now waits for an approver."}</p>
      {result.standardMisfit && result.standardMisfit.length > 0 && <p className="mt-2 text-xs text-zinc-400">It didn&apos;t fit the standard change, so it went for normal approval: {result.standardMisfit.join(" ")}</p>}
      {result.riskReasons.length > 0 && <ul className="mt-2 list-disc space-y-1 pl-4 text-xs text-zinc-400">{result.riskReasons.map((r) => <li key={r}>{r}</li>)}</ul>}
      <p className="mt-2 text-xs text-zinc-400">Deploy under it by entering <span className="font-mono">{result.key}</span> as the change ticket when its window is open.</p>
      <button type="button" className="cockpit-btn cockpit-btn-sm mt-3" onClick={() => onDone(result.key)}>Done</button>
    </div>
  );
  return (
    <form onSubmit={(e) => void submit(e)} className="mt-4 grid gap-4 rounded-lg border border-white/10 p-4 text-xs text-zinc-400 lg:grid-cols-[minmax(0,1fr)_280px]" aria-label="New change ticket">
      <div className="space-y-4">
      <div className="grid gap-4 md:grid-cols-2">
        <div role="radiogroup" aria-label="Kind of change" className="flex flex-wrap gap-2 md:col-span-2">
          {([["normal", "Normal"], ["standard", "Standard"], ["emergency", "Emergency"]] as const).map(([type, label]) => (
            <button key={type} type="button" role="radio" aria-checked={f.changeType === type} disabled={type === "standard" && !standards.length}
              title={type === "standard" && !standards.length ? "No standard changes are approved yet; set them up below." : undefined}
              className={`cockpit-btn cockpit-btn-sm${f.changeType === type ? " cockpit-btn-primary" : ""}`} onClick={() => chooseType(type)}>{label}</button>
          ))}
        </div>
        {f.changeType === "standard" && <label className="block md:col-span-2">Standard change<select value={f.standardChangeId} onChange={(e) => chooseType("standard", e.target.value)} className={field}>{standards.map((sc) => <option key={sc.id} value={sc.id}>{sc.name} · {sc.environmentName}, up to {sc.maxMinutes} min{sc.repositoryFullName ? `, ${sc.repositoryFullName}` : ""}</option>)}</select></label>}
        {f.changeType === "emergency" && <label className="block md:col-span-2">What is broken, and why it can&apos;t wait<textarea required rows={2} maxLength={1000} value={f.emergencyReason} onChange={(e) => set({ emergencyReason: e.target.value })} placeholder="Checkout returns errors for every card payment since 14:05" className={field} /></label>}
        <label className="block md:col-span-2">What changes<input required maxLength={160} value={f.title} onChange={(e) => set({ title: e.target.value })} placeholder="Ship the checkout fix to production" className={field} /></label>
        <label className="block">Environment<select value={f.environmentId} disabled={!!standard} onChange={(e) => set({ environmentId: e.target.value })} className={field}>{list.environments.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}</select></label>
        <div className="grid grid-cols-[1fr_auto] gap-2">
          <label className="block">Window starts<input type="datetime-local" required value={f.start} onChange={(e) => set({ start: e.target.value })} className={field} /></label>
          <label className="block">Length<select value={f.minutes} onChange={(e) => set({ minutes: Number(e.target.value) })} className={field}>{lengths.map((m) => <option key={m} value={m}>{m < 60 ? `${m} min` : `${m / 60} h`}</option>)}</select></label>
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
        <button type="submit" className="cockpit-btn cockpit-btn-primary cockpit-btn-sm" disabled={busy}>{f.changeType === "emergency" ? "Raise emergency change" : f.changeType === "standard" && preview?.preApproved ? "Raise, pre-approved" : "Raise change ticket"}</button>
        <button type="button" className="cockpit-btn cockpit-btn-sm" onClick={() => onDone(null)}>Cancel</button>
      </div>
      </div>
      <aside aria-label="Risk as typed" aria-live="polite" className="cockpit-ticket-detail space-y-2 self-start">
        <p className="text-[11px] uppercase tracking-wide text-zinc-500">Risk as typed</p>
        {!preview ? <p>{previewNote || "Pick an environment and a window to see the risk."}</p> : <>
          <p className="inline-flex items-center gap-2 text-sm text-zinc-100"><span aria-hidden className={`h-2 w-2 rounded-full ${RISK_DOT[preview.risk] ?? "bg-zinc-500"}`} />{RISK_LABEL[preview.risk] ?? preview.risk}</p>
          <p className="text-zinc-200">{previewHeadline(preview)}</p>
          {preview.standardMisfit && preview.standardMisfit.length > 0 && <ul className="list-disc space-y-1 pl-4">{preview.standardMisfit.map((r) => <li key={r}>{r}</li>)}</ul>}
          {preview.riskReasons.length > 0 ? <ul className="list-disc space-y-1 pl-4">{preview.riskReasons.map((r) => <li key={r}>{r}</li>)}</ul> : <p>Nothing raises the risk.</p>}
          {preview.conflicts.overlapping.length > 0 && <p>Same time as {preview.conflicts.overlapping.join(", ")}.</p>}
        </>}
        <p className="text-zinc-500">From the environment, freezes, change windows, other bookings, recent failed deploys and whether there&apos;s a rollback plan. High risk needs two approvers.</p>
      </aside>
    </form>
  );
}
