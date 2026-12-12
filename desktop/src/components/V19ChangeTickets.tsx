/**
 * Tickets → Change requests: V19's own change tickets (V19-<n>) above the release plans. Tickets sit
 * in lanes in the order you act on them (needs your decision, happening now, coming up, finished),
 * each with a five-step track and the one time that matters, kept fresh while the screen is open.
 * Raising one shows its risk as you type and the free slots straight away. Same data and rules as
 * the cockpit (lib/changeTickets/v19/ticketHttp.ts).
 *
 * Round 3: a ticket is a normal, standard (pre-approved, set up in the cockpit) or emergency change.
 * An emergency waiting on you comes first, and once it has been deployed someone other than the
 * requester writes its review here.
 */
import { metricsLine } from "../../../lib/changeTickets/v19/changeMetrics";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { desktopClient } from "../lib/desktopClient";
import { Notice } from "./Notice";
import {
  canDeployUnder, fromLocalInput, groupTickets, nextStep, phaseLabel, emergencySummary, needsYouText, previewHeadline, reviewCue, RISK_LABEL, shortTime, ticketError, ticketTrack, timeCue,
  toLocalInput, trackSummary, rescheduleHeadline, rescheduledText, typeBadge, windowText,
  type ReschedulePreview, type SlotData, type TicketList, type TicketPreview, type TicketRow, type TrackStep,
} from "../../../lib/changeTickets/v19/ticketPresentation";

const RISK_DOT: Record<string, string> = { low: "bg-emerald-400", medium: "bg-sky-400", high: "bg-red-400" };
const input = "mt-1 block w-full rounded-md border border-white/10 bg-black/30 px-2 py-1.5 text-sm text-zinc-100";
const REFRESH_MS = 30_000;

/** Re-renders every `ms` so countdowns stay true without refetching. */
function useNow(ms: number, on: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { if (!on) return; const t = window.setInterval(() => setNow(Date.now()), ms); return () => window.clearInterval(t); }, [ms, on]);
  return now;
}

export type DeployUnderTicket = (t: TicketRow) => void;

export function V19ChangeTickets({ active, prefill, onDeployUnder }: { active: boolean; prefill?: { environmentId: string; start: string; nonce: number } | null; onDeployUnder?: DeployUnderTicket }) {
  const [list, setList] = useState<TicketList | null>(null);
  const [error, setError] = useState<string>();
  const [open, setOpen] = useState(false);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [flash, setFlash] = useState<string>();
  const [readAt, setReadAt] = useState(0);
  const now = useNow(15_000, active);
  const load = useCallback(async () => {
    const r = await desktopClient.getChangeTickets();
    if (r.ok) { setList(r.data); setError(undefined); setReadAt(Date.now()); } else setError(ticketError(r.error, "Change tickets couldn't be read. Try again."));
  }, []);
  // Fresh on show, every 30 seconds while shown, and when the window comes back into focus.
  useEffect(() => {
    if (!active) return;
    void load();
    const t = window.setInterval(() => void load(), REFRESH_MS);
    const onFocus = () => void load();
    window.addEventListener("focus", onFocus);
    return () => { window.clearInterval(t); window.removeEventListener("focus", onFocus); };
  }, [active, load]);
  useEffect(() => { if (prefill) setOpen(true); }, [prefill]);
  useEffect(() => { if (!flash) return; const t = window.setTimeout(() => setFlash(undefined), 6000); return () => window.clearTimeout(t); }, [flash]);

  const lanes = list ? groupTickets(list.tickets) : [];
  const firstDecision = lanes.find((l) => l.lane === "needs_you")?.tickets[0]?.id;
  const needsYou = list ? needsYouText(list.needsYou) : null;
  const emergencies = list ? emergencySummary(list.tickets, now) : null;
  const record = list?.metrics ? metricsLine(list.metrics) : null;
  return (
    <section aria-labelledby="v19-change-tickets-title" className="glass-card space-y-3 p-4">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 id="v19-change-tickets-title" className="text-sm font-semibold text-zinc-100">Change tickets{needsYou && <span className="ml-2 text-xs font-normal text-zinc-400">{needsYou}</span>}</h2>
          <p className="mt-1 text-xs text-zinc-400">Short V19 tickets for one environment and window.{readAt > 0 && <span className="change-ticket-fresh"> Up to date {now - readAt < 60_000 ? "just now" : `${Math.round((now - readAt) / 60_000)} min ago`}.</span>}</p>
          {emergencies && <p className={`mt-1 text-xs ${emergencies.overdue ? "text-red-300" : "text-zinc-400"}`}>{emergencies.text}</p>}
          {record && <p className={`mt-1 text-xs ${record.tone === "red" ? "text-red-300" : "text-zinc-400"}`}>{record.text}</p>}
          <details className="craft-how"><summary>How it works</summary><p>Someone other than you approves; deploy under it by entering its number, or with Deploy under it once its window opens. It closes itself from what the deploy did. A standard change your owners approved once is approved as soon as you raise it, if it fits. An emergency needs one approver and a review after it goes out; a freeze still stops it (use break-glass for that). Release plans below hold the full plan when you need one.</p></details>
        </div>
        {!open && <button type="button" className="btn-secondary btn-sm" disabled={!list} onClick={() => setOpen(true)}>New change ticket</button>}
      </div>
      {error && <Notice onRetry={() => void load()}>{error}</Notice>}
      {flash && <p role="status" className="change-ticket-flash text-xs text-zinc-200">{flash}</p>}
      {open && list && <NewTicket key={prefill?.nonce ?? 0} list={list} prefill={prefill ?? null} onDone={(key) => { setOpen(false); if (key) { void load(); setExpanded(key); } }} />}
      {list && (list.tickets.length === 0
        ? <p className="craft-empty-line">No change tickets yet.</p>
        : lanes.map((lane) => {
          const rows = lane.lane === "done" ? lane.tickets.slice(0, 25) : lane.tickets;
          const items = <ul aria-label={lane.title} className="divide-y divide-white/[0.06]">
            {rows.map((t) => <Item key={t.id} t={t} me={list.me} now={now} lead={!open && t.id === firstDecision} expanded={expanded === t.key} onToggle={() => setExpanded(expanded === t.key ? null : t.key)} onChanged={async (msg) => { setFlash(msg); await load(); }} onDeployUnder={onDeployUnder} />)}
          </ul>;
          return lane.lane === "done"
            ? <details key={lane.lane} className="change-ticket-lane" data-lane={lane.lane}><summary className="text-xs font-medium text-zinc-400">{lane.title} <span className="text-zinc-500">{lane.tickets.length}</span></summary>{items}</details>
            : <div key={lane.lane} className="change-ticket-lane" data-lane={lane.lane}><h3 className="text-xs font-medium text-zinc-300">{lane.title} <span className="text-zinc-500">{lane.tickets.length}</span></h3>{items}</div>;
        }))}
    </section>
  );
}

const TRACK_TONE: Record<TrackStep["state"], string> = { done: "bg-zinc-300", current: "bg-sky-400", todo: "bg-white/10", stopped: "bg-red-400", warn: "bg-amber-300" };

/** Five short bars from raised to closed. */
export function TicketTrack({ track }: { track: TrackStep[] }) {
  const words = trackSummary(track);
  return (
    <span className="change-ticket-track inline-flex items-center gap-[3px]" title={words}>
      {track.map((s) => <span key={s.id} aria-hidden="true" className={`h-1 w-4 rounded-full ${TRACK_TONE[s.state]}`} />)}
      <span className="sr-only">{words}</span>
    </span>
  );
}

function Item({ t, me, now, lead, expanded, onToggle, onChanged, onDeployUnder }: { t: TicketRow; me: string; now: number; lead: boolean; expanded: boolean; onToggle: () => void; onChanged: (message: string) => Promise<void>; onDeployUnder?: DeployUnderTicket }) {
  const phase = phaseLabel(t);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  async function act(action: "approve" | "reject" | "cancel" | "review") {
    if (action === "reject" && !note.trim()) { setError("Write why in the note, then reject."); if (!expanded) onToggle(); return; }
    if (action === "review" && !note.trim()) { setError("Write what happened and what should change, then save the review."); if (!expanded) onToggle(); return; }
    setBusy(true); setError(undefined);
    const r = await desktopClient.changeTicketAction({ action, id: t.id, note: note || undefined });
    setBusy(false);
    if (!r.ok) { setError(ticketError(r.error, "That didn't save. Try again.")); return; }
    setNote("");
    await onChanged(action === "review" ? `Saved the review of ${t.key}.` : action === "cancel" ? `Withdrew ${t.key}; its slot on the deploy calendar is freed.`
      : action === "reject" ? `Rejected ${t.key}. ${t.requestedBy.name} sees your note.`
      : r.data.state === "approved" ? `Approved ${t.key}. It can be deployed in its window.` : `Approved ${t.key}. It needs one more approver.`);
  }
  const closure = t.progress.closure;
  const step = nextStep(t, me);
  const deployable = onDeployUnder && canDeployUnder(t, me);
  const badge = typeBadge(t);
  const review = reviewCue(t, now);
  return (
    <li className="py-3 text-sm" data-phase={t.progress.phase}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <button type="button" onClick={onToggle} aria-expanded={expanded} className="change-ticket-row min-w-0 flex-1 text-left">
          <p className="text-zinc-100"><span className="mr-2 font-mono text-xs text-zinc-400">{t.key}</span>{t.title}{badge && <span data-type={t.changeType} className={`change-ticket-type ml-2 rounded px-1.5 py-0.5 text-xs ${badge.tone === "red" ? "bg-red-500/15 text-red-200" : "bg-sky-500/15 text-sky-200"}`}>{badge.text}</span>}</p>
          <p className="change-ticket-meta mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-zinc-400">
            <span>{t.environmentName}</span>
            <span title={windowText(t.windowStart, t.windowEnd)}>{timeCue(t, now)}</span>
            <span className="inline-flex items-center gap-1.5"><span aria-hidden="true" className={`h-1.5 w-1.5 rounded-full ${RISK_DOT[t.risk] ?? "bg-zinc-500"}`} />{RISK_LABEL[t.risk] ?? t.risk}</span>
            <span className="inline-flex items-center gap-2"><TicketTrack track={ticketTrack(t)} /><span className={phase.tone === "red" ? "text-red-300" : undefined}>{phase.text}</span></span>
            {review && <span className={review.overdue ? "text-red-300" : undefined}>{review.text}</span>}
          </p>
        </button>
        <div className="change-ticket-actions flex flex-wrap gap-2">
          {deployable && <button type="button" className="btn-primary btn-sm" onClick={() => onDeployUnder(t)}>Deploy under it</button>}
          {t.canReview && <button type="button" className={`${lead ? "btn-primary" : "btn-secondary"} btn-sm`} disabled={busy} onClick={() => (expanded && note.trim() ? void act("review") : expanded ? setError("Write what happened and what should change, then save the review.") : onToggle())}>{expanded ? "Save review" : "Write review"}</button>}
          {t.canDecide && <button type="button" className={`${lead ? "btn-primary" : "btn-secondary"} btn-sm`} disabled={busy} onClick={() => void act("approve")}>Approve</button>}
          {t.canDecide && <button type="button" className="btn-secondary btn-sm" disabled={busy} onClick={() => void act("reject")}>Reject</button>}
          {t.canCancel && !deployable && <button type="button" className="btn-secondary btn-sm" disabled={busy} onClick={() => void act("cancel")}>Withdraw</button>}
        </div>
      </div>
      {step && <p className="change-ticket-next mt-1 text-xs text-zinc-300">{step}</p>}
      {error && <p role="alert" className="mt-2 text-xs text-red-300">{error}</p>}
      {expanded && <div className="change-ticket-detail mt-3 grid gap-3 text-xs text-zinc-400 md:grid-cols-2">
        <div className="space-y-2">
          <p>Raised by {t.requestedBy.name}, {shortTime(t.createdAt)}</p>
          {t.emergencyReason && <p className="whitespace-pre-wrap text-zinc-300"><span className="text-zinc-500">Why it couldn&apos;t wait: </span>{t.emergencyReason}</p>}
          {t.standardChange && <p>Raised from the standard change &ldquo;{t.standardChange.name}&rdquo;.</p>}
          <p>Window {windowText(t.windowStart, t.windowEnd)}</p>
          {t.repositoryFullName && <p className="font-mono">{t.repositoryFullName}{t.commitSha ? ` @ ${t.commitSha.slice(0, 12)}` : ""}</p>}
          {!t.commitSha && <p>Any commit may be deployed under it.</p>}
          {t.summary && <p className="whitespace-pre-wrap text-zinc-300">{t.summary}</p>}
          {t.testPlan && <p className="whitespace-pre-wrap"><span className="text-zinc-500">How it&apos;s checked: </span>{t.testPlan}</p>}
          {t.rollbackPlan && <p className="whitespace-pre-wrap"><span className="text-zinc-500">Rollback: </span>{t.rollbackPlan}</p>}
        </div>
        <div className="space-y-2">
          {t.riskReasons.length > 0 ? <ul className="list-disc space-y-1 pl-4">{t.riskReasons.map((r) => <li key={r}>{r}</li>)}</ul> : <p>Nothing raised the risk.</p>}
          <p>Approvals {t.approvals.length} of {t.requiredApprovals}{t.approvals.length ? `: ${t.approvals.map((a) => a.name).join(", ")}` : ""}</p>
          {t.decisionNote && <p>{t.state === "rejected" ? "Rejected" : "Note"} by {t.decidedBy}: {t.decisionNote}</p>}
          {closure && <p>Closed {shortTime(closure.closedAt)}: {closure.summary}</p>}
          {t.review && <p className="whitespace-pre-wrap"><span className="text-zinc-500">Review by {t.review.name}, {shortTime(t.review.at)}: </span><span className="text-zinc-300">{t.review.note}</span></p>}
          {t.canCancel && deployable && <button type="button" className="btn-secondary btn-sm" disabled={busy} onClick={() => void act("cancel")}>Withdraw</button>}
        </div>
        {t.canReschedule && <div className="md:col-span-2"><MoveWindow t={t} onMoved={onChanged} /></div>}
        {(t.canDecide || t.canCancel || t.canReview) && <label className="block md:col-span-2">{t.canReview ? "Review: what happened, and what should change so it doesn't need an emergency next time" : `Note${t.canDecide ? " (needed to reject)" : ""}`}<textarea rows={2} maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} className={input} /></label>}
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
  const post = (body: Record<string, unknown>) => desktopClient.changeTicketAction(body) as Promise<{ ok: true; data: ReschedulePreview } | { ok: false; error?: string }>;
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
    void desktopClient.getChangeSlots(t.environmentId, minutes).then((r) => { if (live) setSlotRead({ key: slotKey, data: r.ok ? r.data : null }); });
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
  if (!open) return <button type="button" className="btn-secondary btn-sm" onClick={() => setOpen(true)}>Move the window</button>;
  const chips = slots && !slots.ruleUnreadable ? slots.slots.slice(0, 4) : [];
  return (
    <div className="change-ticket-move space-y-2 rounded-md border border-white/10 p-3 md:col-span-2">
      <div className="flex flex-wrap items-end gap-3">
        <label className="block">New start<input type="datetime-local" value={start} onChange={(e) => setStart(e.target.value)} className={input} /></label>
        <label className="block">Length (minutes)<input type="number" min={15} max={4320} step={15} value={minutes} onChange={(e) => setMinutes(Math.max(15, Math.min(4320, Number(e.target.value) || 15)))} className={input} /></label>
        <button type="button" className="btn-primary btn-sm" disabled={busy || same || !windowStart} onClick={() => void move()}>{busy ? "Moving…" : "Move"}</button>
        <button type="button" className="btn-secondary btn-sm" disabled={busy} onClick={() => { setOpen(false); setError(undefined); }}>Keep the window</button>
      </div>
      {chips.length > 0 && <div className="flex flex-wrap items-center gap-2"><span>Free:</span>{chips.map((s) => {
        const picked = toLocalInput(s.start) === start;
        return <button key={s.start} type="button" aria-pressed={picked} title={s.failureNote ?? undefined} className={picked ? "btn-primary btn-sm" : "btn-secondary btn-sm"} onClick={() => setStart(toLocalInput(s.start))}>{shortTime(s.start)}</button>;
      })}</div>}
      <p aria-live="polite" className="text-zinc-300">{same ? "Pick a new start or length." : preview ? rescheduleHeadline(preview) : note ?? "Checking the new window…"}</p>
      {preview && !same && (preview.conflicts.outsideWindows || preview.conflicts.overlapping.length > 0) && <p>{preview.conflicts.outsideWindows ? "Part of it is outside this environment's change windows. " : ""}{preview.conflicts.overlapping.length > 0 ? `It overlaps ${preview.conflicts.overlapping.join(", ")}.` : ""}</p>}
      {error && <p role="alert" className="text-red-300">{error}</p>}
    </div>
  );
}

function NewTicket({ list, prefill, onDone }: { list: TicketList; prefill: { environmentId: string; start: string } | null; onDone: (key: string | null) => void }) {
  const soon = new Date(Date.now() + 3_600_000); soon.setMinutes(0, 0, 0);
  const start = prefill && Date.parse(prefill.start) > Date.now() ? prefill.start : soon.toISOString();
  const env = list.environments.some((e) => e.id === prefill?.environmentId) ? prefill!.environmentId : list.environments.find((e) => e.production)?.id ?? list.environments[0]?.id ?? "";
  const [f, setF] = useState({ title: "", environmentId: env, start: toLocalInput(start), minutes: 60, repositoryFullName: "", commitSha: "", testPlan: "", rollbackPlan: "", changeType: "normal" as "normal" | "standard" | "emergency", standardChangeId: "", emergencyReason: "" });
  const standards = (list.standardChanges ?? []).filter((sc) => sc.state === "active");
  const standard = f.changeType === "standard" ? standards.find((sc) => sc.id === f.standardChangeId) ?? null : null;
  const lengths = [30, 60, 120, 240, 480].filter((m) => (f.changeType === "emergency" ? m <= 360 : standard ? m <= standard.maxMinutes : true));
  /** Switching type sets what that type implies: a standard change's environment and length, an emergency's start now. */
  function chooseType(type: "normal" | "standard" | "emergency", standardChangeId = f.standardChangeId) {
    if (type === "standard") {
      const sc = standards.find((x) => x.id === standardChangeId) ?? standards[0];
      if (!sc) return;
      set({ changeType: "standard", standardChangeId: sc.id, environmentId: sc.environmentId, minutes: Math.min(f.minutes, [30, 60, 120, 240].filter((m) => m <= sc.maxMinutes).pop() ?? 30), repositoryFullName: f.repositoryFullName || sc.repositoryFullName || "" });
    } else if (type === "emergency") {
      set({ changeType: "emergency", start: toLocalInput(new Date().toISOString()), minutes: Math.min(f.minutes, 240) });
    } else set({ changeType: "normal" });
  }
  const [slotRead, setSlotRead] = useState<{ key: string; data: SlotData | null; error?: string } | null>(null);
  const [previewRead, setPreviewRead] = useState<{ key: string; data: TicketPreview | null; note?: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [made, setMade] = useState<{ key: string; risk: string; riskReasons: string[]; preApproved: boolean; changeType: string; standardMisfit: string[] } | null>(null);
  const set = (p: Partial<typeof f>) => setF((v) => ({ ...v, ...p }));
  const windowStart = fromLocalInput(f.start);
  const windowEnd = windowStart ? new Date(Date.parse(windowStart) + f.minutes * 60_000).toISOString() : null;
  // Each answer is kept with the inputs it was worked out for, so nothing stale is ever shown.
  const slotKey = f.environmentId ? `${f.environmentId}|${f.minutes}` : null;
  const slots = slotRead?.key === slotKey ? slotRead.data : null;
  const slotError = slotRead?.key === slotKey ? slotRead.error : undefined;
  const previewKey = f.environmentId && windowStart && windowEnd ? JSON.stringify([f.environmentId, windowStart, windowEnd, f.commitSha, f.rollbackPlan, f.repositoryFullName, f.changeType, f.standardChangeId]) : null;
  const typed = { changeType: f.changeType, standardChangeId: f.changeType === "standard" ? f.standardChangeId : undefined, emergencyReason: f.changeType === "emergency" ? f.emergencyReason : undefined };
  const preview = previewRead?.key === previewKey ? previewRead.data : null;
  const previewNote = previewRead?.key === previewKey ? previewRead.note : undefined;

  // Free slots appear as soon as the form opens, and again when the environment or length changes.
  useEffect(() => {
    if (!slotKey) return;
    let live = true;
    void desktopClient.getChangeSlots(f.environmentId, f.minutes).then((r) => {
      if (live) setSlotRead(r.ok ? { key: slotKey, data: r.data } : { key: slotKey, data: null, error: ticketError(r.error, "Free slots couldn't be worked out.") });
    });
    return () => { live = false; };
  }, [slotKey, f.environmentId, f.minutes]);

  // The risk V19 would give it, worked out on the server as you type (nothing is saved).
  useEffect(() => {
    if (!previewKey || !windowStart || !windowEnd) return;
    let live = true;
    const t = window.setTimeout(() => {
      void desktopClient.previewChangeTicket({ environmentId: f.environmentId, windowStart, windowEnd, commitSha: f.commitSha || undefined, rollbackPlan: f.rollbackPlan || undefined, repositoryFullName: f.repositoryFullName || undefined, ...typed }).then((r) => {
        if (!live) return;
        if (!r.ok) setPreviewRead({ key: previewKey, data: null });
        else if ("incomplete" in r.data && r.data.incomplete) setPreviewRead({ key: previewKey, data: null, note: ticketError(r.data.incomplete, "") });
        else setPreviewRead({ key: previewKey, data: r.data as TicketPreview });
      });
    }, 350);
    return () => { live = false; window.clearTimeout(t); };
    // `typed` is derived from f.changeType and f.standardChangeId, which previewKey already holds.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [previewKey, f.environmentId, windowStart, windowEnd, f.commitSha, f.rollbackPlan, f.repositoryFullName]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!windowStart || !windowEnd) { setError("Set when the window starts."); return; }
    if (f.changeType === "emergency" && !f.emergencyReason.trim()) { setError(ticketError("emergency_reason_required", "Say what is broken.")); return; }
    setBusy(true); setError(undefined);
    const r = await desktopClient.changeTicketAction({ action: "create", title: f.title, environmentId: f.environmentId, windowStart, windowEnd, repositoryFullName: f.repositoryFullName || undefined, commitSha: f.commitSha || undefined, testPlan: f.testPlan || undefined, rollbackPlan: f.rollbackPlan || undefined, ...typed });
    setBusy(false);
    if (!r.ok) { setError(ticketError(r.error, "The ticket couldn't be saved. Try again.")); return; }
    setMade({ key: r.data.key ?? "", risk: r.data.risk ?? "", riskReasons: r.data.riskReasons ?? [], preApproved: !!r.data.preApproved, changeType: r.data.changeType ?? "normal", standardMisfit: r.data.standardMisfit ?? [] });
  }
  if (!list.environments.length) return <p className="text-xs text-zinc-400">Add an environment first (Settings → Environments); every change ticket names one.</p>;
  if (made) return <div role="status" className="rounded-md border border-white/10 p-3 text-xs text-zinc-300">
    <p className="text-sm text-zinc-100">Raised <span className="font-mono">{made.key}</span>, {RISK_LABEL[made.risk]?.toLowerCase()}. {made.preApproved
      ? "It is pre-approved as a standard change, so you can deploy under it once its window opens."
      : made.changeType === "emergency" ? "It waits for one approver, and its window is on the deploy calendar."
      : "It now waits for an approver, and its window is on the deploy calendar."}</p>
    {made.standardMisfit.length > 0 && <p className="mt-2">It didn&apos;t fit the standard change, so it went for normal approval: {made.standardMisfit.join(" ")}</p>}
    {made.riskReasons.length > 0 && <ul className="mt-2 list-disc space-y-1 pl-4 text-zinc-400">{made.riskReasons.map((r) => <li key={r}>{r}</li>)}</ul>}
    <button type="button" className="btn-secondary btn-sm mt-3" onClick={() => onDone(made.key)}>Done</button>
  </div>;
  const chips = slots && !slots.ruleUnreadable ? [...(slots.quietest ? [{ ...slots.quietest, quiet: true }] : []), ...slots.slots.map((s) => ({ ...s, quiet: false }))].slice(0, 6) : [];
  return (
    <form onSubmit={(e) => void submit(e)} aria-label="New change ticket" className="change-ticket-form grid gap-4 rounded-md border border-white/10 p-3 text-xs text-zinc-400 lg:grid-cols-[minmax(0,1fr)_260px]">
      <div className="grid content-start gap-3 md:grid-cols-2">
        <div role="radiogroup" aria-label="Kind of change" className="change-ticket-kinds flex flex-wrap gap-2 md:col-span-2">
          {([["normal", "Normal"], ["standard", "Standard"], ["emergency", "Emergency"]] as const).map(([type, label]) => (
            <button key={type} type="button" role="radio" aria-checked={f.changeType === type} disabled={type === "standard" && !standards.length}
              title={type === "standard" && !standards.length ? "No standard changes are approved yet. Owners and admins set them up in the cockpit (Tickets)." : undefined}
              className={`${f.changeType === type ? "btn-primary" : "btn-secondary"} btn-sm`} onClick={() => chooseType(type)}>{label}</button>
          ))}
        </div>
        {f.changeType === "standard" && <label className="block md:col-span-2">Standard change<select value={f.standardChangeId} onChange={(e) => chooseType("standard", e.target.value)} className={input}>{standards.map((sc) => <option key={sc.id} value={sc.id}>{sc.name} · {sc.environmentName}, up to {sc.maxMinutes} min{sc.repositoryFullName ? `, ${sc.repositoryFullName}` : ""}</option>)}</select></label>}
        {f.changeType === "emergency" && <label className="block md:col-span-2">What is broken, and why it can&apos;t wait<textarea required rows={2} maxLength={1000} value={f.emergencyReason} onChange={(e) => set({ emergencyReason: e.target.value })} placeholder="Checkout returns errors for every card payment since 14:05" className={input} /></label>}
        <label className="block md:col-span-2">What changes<input required maxLength={160} value={f.title} onChange={(e) => set({ title: e.target.value })} placeholder="Ship the checkout fix to production" className={input} /></label>
        <label className="block">Environment<select value={f.environmentId} disabled={!!standard} onChange={(e) => set({ environmentId: e.target.value })} className={input}>{list.environments.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}</select></label>
        <div className="grid grid-cols-[1fr_auto] gap-2">
          <label className="block">Window starts<input type="datetime-local" required value={f.start} onChange={(e) => set({ start: e.target.value })} className={input} /></label>
          <label className="block">Length<select value={f.minutes} onChange={(e) => set({ minutes: Number(e.target.value) })} className={input}>{lengths.map((m) => <option key={m} value={m}>{m < 60 ? `${m} min` : `${m / 60} h`}</option>)}</select></label>
        </div>
        <div className="md:col-span-2" aria-live="polite">
          <p>Free slots{slots && slots.historyDeploys > 0 ? `, judged from ${slots.historyDeploys} deploys here in 90 days` : ""}</p>
          {!slots && !slotError && <p className="mt-1 text-zinc-500">Finding free slots…</p>}
          {slotError && <p className="mt-1">{slotError}</p>}
          {slots && (slots.ruleUnreadable ? <p className="mt-1">This environment&apos;s change window rule can&apos;t be read.</p> : chips.length === 0 ? <p className="mt-1">No free slot of that length in the next 14 days.</p>
            : <div className="mt-1 flex flex-wrap gap-2">{chips.map((s) => {
              const picked = toLocalInput(s.start) === f.start;
              return <button key={`${s.start}${s.quiet}`} type="button" aria-pressed={picked} title={s.failureNote ?? undefined} className={`${picked ? "btn-primary" : "btn-secondary"} btn-sm`} onClick={() => set({ start: toLocalInput(s.start) })}>{shortTime(s.start)}{s.quiet ? " · fewest failures" : ""}</button>;
            })}</div>)}
        </div>
        <label className="block">Repository (optional)<input value={f.repositoryFullName} onChange={(e) => set({ repositoryFullName: e.target.value })} placeholder="acme/web" className={`${input} font-mono`} /></label>
        <label className="block">Commit (optional)<input value={f.commitSha} onChange={(e) => set({ commitSha: e.target.value })} placeholder="3f9c2ab" className={`${input} font-mono`} /></label>
        <label className="block">How you&apos;ll check it worked<textarea rows={2} maxLength={4000} value={f.testPlan} onChange={(e) => set({ testPlan: e.target.value })} className={input} /></label>
        <label className="block">How you&apos;ll roll it back<textarea rows={2} maxLength={4000} value={f.rollbackPlan} onChange={(e) => set({ rollbackPlan: e.target.value })} className={input} /></label>
        {error && <p role="alert" className="text-red-300 md:col-span-2">{error}</p>}
        <div className="flex gap-2 md:col-span-2"><button type="submit" className="btn-primary btn-sm" disabled={busy}>{f.changeType === "emergency" ? "Raise emergency change" : f.changeType === "standard" && preview?.preApproved ? "Raise, pre-approved" : "Raise change ticket"}</button><button type="button" className="btn-secondary btn-sm" onClick={() => onDone(null)}>Cancel</button></div>
      </div>
      <RiskPreview preview={preview} note={previewNote} />
    </form>
  );
}

function RiskPreview({ preview, note }: { preview: TicketPreview | null; note?: string }) {
  return (
    <aside aria-label="Risk as typed" aria-live="polite" className="change-ticket-preview space-y-2 rounded-md border border-white/10 p-3">
      <p className="text-[11px] uppercase tracking-wide text-zinc-500">Risk as typed</p>
      {!preview ? <p>{note || "Pick an environment and a window to see the risk."}</p> : <>
        <p className="inline-flex items-center gap-2 text-sm text-zinc-100"><span aria-hidden="true" className={`h-2 w-2 rounded-full ${RISK_DOT[preview.risk] ?? "bg-zinc-500"}`} />{RISK_LABEL[preview.risk] ?? preview.risk}</p>
        <p className="change-ticket-headline text-zinc-200">{previewHeadline(preview)}</p>
        {preview.standardMisfit && preview.standardMisfit.length > 0 && <ul className="list-disc space-y-1 pl-4">{preview.standardMisfit.map((r) => <li key={r}>{r}</li>)}</ul>}
        {preview.riskReasons.length > 0 ? <ul className="list-disc space-y-1 pl-4">{preview.riskReasons.map((r) => <li key={r}>{r}</li>)}</ul> : <p>Nothing raises the risk.</p>}
        {preview.conflicts.overlapping.length > 0 && <p>Same time as {preview.conflicts.overlapping.join(", ")}.</p>}
      </>}
    </aside>
  );
}
