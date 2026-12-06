/**
 * Tickets → Change requests: V19's own change tickets (V19-<n>) above the release plans. Raise one in
 * a few fields, let V19 find a free slot, approve or reject other people's, and follow each to its
 * closure. Same data and rules as the cockpit (lib/changeTickets/v19/ticketHttp.ts).
 */
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { desktopClient } from "../lib/desktopClient";
import {
  fromLocalInput, phaseLabel, RISK_LABEL, shortTime, ticketError, toLocalInput, windowText,
  type SlotData, type TicketList, type TicketRow,
} from "../../../lib/changeTickets/v19/ticketPresentation";

const DOT: Record<string, string> = { neutral: "bg-zinc-500", blue: "bg-sky-400", green: "bg-emerald-400", red: "bg-red-400", amber: "bg-amber-400" };
const RISK_DOT: Record<string, string> = { low: "bg-emerald-400", medium: "bg-sky-400", high: "bg-red-400" };
const input = "mt-1 block w-full rounded-md border border-white/10 bg-black/30 px-2 py-1.5 text-sm text-zinc-100";

export function V19ChangeTickets({ active, prefill }: { active: boolean; prefill?: { environmentId: string; start: string; nonce: number } | null }) {
  const [list, setList] = useState<TicketList | null>(null);
  const [error, setError] = useState<string>();
  const [open, setOpen] = useState(false);
  const [expanded, setExpanded] = useState<string | null>(null);
  const load = useCallback(async () => {
    const r = await desktopClient.getChangeTickets();
    if (r.ok) { setList(r.data); setError(undefined); } else setError(ticketError(r.error, "Change tickets couldn't be read. Try again."));
  }, []);
  useEffect(() => { if (active) void load(); }, [active, load]);
  useEffect(() => { if (prefill) setOpen(true); }, [prefill]);

  return (
    <section aria-labelledby="v19-change-tickets-title" className="glass-card space-y-3 p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 id="v19-change-tickets-title" className="text-sm font-semibold text-zinc-100">Change tickets{list && list.needsYou > 0 && <span className="ml-2 text-xs font-normal text-zinc-400">{list.needsYou} need{list.needsYou === 1 ? "s" : ""} your decision</span>}</h2>
          <p className="mt-1 text-xs text-zinc-400">Short V19 tickets for one environment and window. Someone other than you approves; deploy under it by entering its number. It closes itself from what the deploy did. Release plans below hold the full plan when you need one.</p>
        </div>
        {!open && <button type="button" className="btn-secondary btn-sm" disabled={!list} onClick={() => setOpen(true)}>New change ticket</button>}
      </div>
      {error && <p role="status" className="text-xs text-zinc-300">{error}</p>}
      {open && list && <NewTicket key={prefill?.nonce ?? 0} list={list} prefill={prefill ?? null} onDone={(key) => { setOpen(false); if (key) { void load(); setExpanded(key); } }} />}
      {list && (list.tickets.length === 0
        ? <p className="text-xs text-zinc-500">No change tickets yet.</p>
        : <ul aria-label="Change tickets" className="divide-y divide-white/[0.06]">
          {list.tickets.slice(0, 25).map((t) => <Item key={t.id} t={t} expanded={expanded === t.key} onToggle={() => setExpanded(expanded === t.key ? null : t.key)} onChanged={load} />)}
        </ul>)}
    </section>
  );
}

function Item({ t, expanded, onToggle, onChanged }: { t: TicketRow; expanded: boolean; onToggle: () => void; onChanged: () => Promise<void> }) {
  const phase = phaseLabel(t);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  async function act(action: "approve" | "reject" | "cancel") {
    if (action === "reject" && !note.trim()) { setError("Write why in the note, then reject."); if (!expanded) onToggle(); return; }
    setBusy(true); setError(undefined);
    const r = await desktopClient.changeTicketAction({ action, id: t.id, note: note || undefined });
    setBusy(false);
    if (!r.ok) { setError(ticketError(r.error, "That didn't save. Try again.")); return; }
    setNote(""); await onChanged();
  }
  const closure = t.progress.closure;
  return (
    <li className="py-3 text-sm">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <button type="button" onClick={onToggle} aria-expanded={expanded} className="min-w-0 flex-1 text-left">
          <p className="text-zinc-100"><span className="mr-2 font-mono text-xs text-zinc-400">{t.key}</span>{t.title}</p>
          <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-zinc-400">
            <span>{t.environmentName}</span><span>{windowText(t.windowStart, t.windowEnd)}</span>
            <span className="inline-flex items-center gap-1.5"><span aria-hidden="true" className={`h-1.5 w-1.5 rounded-full ${RISK_DOT[t.risk] ?? "bg-zinc-500"}`} />{RISK_LABEL[t.risk] ?? t.risk}</span>
            <span className="inline-flex items-center gap-1.5"><span aria-hidden="true" className={`h-1.5 w-1.5 rounded-full ${DOT[phase.tone]}`} />{phase.text}</span>
          </p>
        </button>
        <div className="flex flex-wrap gap-2">
          {t.canDecide && <button type="button" className="btn-primary btn-sm" disabled={busy} onClick={() => void act("approve")}>Approve</button>}
          {t.canDecide && <button type="button" className="btn-secondary btn-sm" disabled={busy} onClick={() => void act("reject")}>Reject</button>}
          {t.canCancel && <button type="button" className="btn-secondary btn-sm" disabled={busy} onClick={() => void act("cancel")}>Withdraw</button>}
        </div>
      </div>
      {error && <p role="alert" className="mt-2 text-xs text-red-300">{error}</p>}
      {expanded && <div className="mt-3 grid gap-3 text-xs text-zinc-400 md:grid-cols-2">
        <div className="space-y-2">
          <p>Raised by {t.requestedBy.name}, {shortTime(t.createdAt)}</p>
          {t.repositoryFullName && <p className="font-mono">{t.repositoryFullName}{t.commitSha ? ` @ ${t.commitSha.slice(0, 12)}` : ""}</p>}
          {!t.commitSha && <p>Any commit may be deployed under it.</p>}
          {t.summary && <p className="whitespace-pre-wrap text-zinc-300">{t.summary}</p>}
          {t.testPlan && <p className="whitespace-pre-wrap"><span className="text-zinc-500">How it&apos;s checked: </span>{t.testPlan}</p>}
          {t.rollbackPlan && <p className="whitespace-pre-wrap"><span className="text-zinc-500">Rollback: </span>{t.rollbackPlan}</p>}
        </div>
        <div className="space-y-2">
          {t.riskReasons.length > 0 && <ul className="list-disc space-y-1 pl-4">{t.riskReasons.map((r) => <li key={r}>{r}</li>)}</ul>}
          <p>Approvals {t.approvals.length} of {t.requiredApprovals}{t.approvals.length ? `: ${t.approvals.map((a) => a.name).join(", ")}` : ""}</p>
          {t.decisionNote && <p>{t.state === "rejected" ? "Rejected" : "Note"} by {t.decidedBy}: {t.decisionNote}</p>}
          {closure && <p>Closed {shortTime(closure.closedAt)}: {closure.summary}</p>}
          {(t.canDecide || t.canCancel) && <label className="block">Note{t.canDecide ? " (needed to reject)" : ""}<textarea rows={2} maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} className={input} /></label>}
        </div>
      </div>}
    </li>
  );
}

function NewTicket({ list, prefill, onDone }: { list: TicketList; prefill: { environmentId: string; start: string } | null; onDone: (key: string | null) => void }) {
  const soon = new Date(Date.now() + 3_600_000); soon.setMinutes(0, 0, 0);
  const start = prefill && Date.parse(prefill.start) > Date.now() ? prefill.start : soon.toISOString();
  const env = list.environments.some((e) => e.id === prefill?.environmentId) ? prefill!.environmentId : list.environments.find((e) => e.production)?.id ?? list.environments[0]?.id ?? "";
  const [f, setF] = useState({ title: "", environmentId: env, start: toLocalInput(start), minutes: 60, repositoryFullName: "", commitSha: "", testPlan: "", rollbackPlan: "" });
  const [slots, setSlots] = useState<SlotData | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [made, setMade] = useState<{ key: string; risk: string; riskReasons: string[] } | null>(null);
  const set = (p: Partial<typeof f>) => setF((v) => ({ ...v, ...p }));
  async function suggest() {
    setSlots(null);
    const r = await desktopClient.getChangeSlots(f.environmentId, f.minutes);
    if (r.ok) setSlots(r.data); else setError(ticketError(r.error, "Free slots couldn't be worked out. Try again."));
  }
  async function submit(e: FormEvent) {
    e.preventDefault();
    const windowStart = fromLocalInput(f.start);
    if (!windowStart) { setError("Set when the window starts."); return; }
    setBusy(true); setError(undefined);
    const r = await desktopClient.changeTicketAction({ action: "create", title: f.title, environmentId: f.environmentId, windowStart, windowEnd: new Date(Date.parse(windowStart) + f.minutes * 60_000).toISOString(), repositoryFullName: f.repositoryFullName || undefined, commitSha: f.commitSha || undefined, testPlan: f.testPlan || undefined, rollbackPlan: f.rollbackPlan || undefined });
    setBusy(false);
    if (!r.ok) { setError(ticketError(r.error, "The ticket couldn't be saved. Try again.")); return; }
    setMade({ key: r.data.key ?? "", risk: r.data.risk ?? "", riskReasons: r.data.riskReasons ?? [] });
  }
  if (!list.environments.length) return <p className="text-xs text-zinc-400">Add an environment first (Settings → Environments); every change ticket names one.</p>;
  if (made) return <div role="status" className="rounded-md border border-white/10 p-3 text-xs text-zinc-300">
    <p className="text-sm text-zinc-100">Raised <span className="font-mono">{made.key}</span>, {RISK_LABEL[made.risk]?.toLowerCase()}. It now waits for an approver.</p>
    {made.riskReasons.length > 0 && <ul className="mt-2 list-disc space-y-1 pl-4 text-zinc-400">{made.riskReasons.map((r) => <li key={r}>{r}</li>)}</ul>}
    <button type="button" className="btn-secondary btn-sm mt-3" onClick={() => onDone(made.key)}>Done</button>
  </div>;
  return (
    <form onSubmit={(e) => void submit(e)} aria-label="New change ticket" className="space-y-3 rounded-md border border-white/10 p-3 text-xs text-zinc-400">
      <div className="grid gap-3 md:grid-cols-2">
        <label className="block md:col-span-2">What changes<input required maxLength={160} value={f.title} onChange={(e) => set({ title: e.target.value })} placeholder="Ship the checkout fix to production" className={input} /></label>
        <label className="block">Environment<select value={f.environmentId} onChange={(e) => { set({ environmentId: e.target.value }); setSlots(null); }} className={input}>{list.environments.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}</select></label>
        <div className="grid grid-cols-[1fr_auto] gap-2">
          <label className="block">Window starts<input type="datetime-local" required value={f.start} onChange={(e) => set({ start: e.target.value })} className={input} /></label>
          <label className="block">Length<select value={f.minutes} onChange={(e) => { set({ minutes: Number(e.target.value) }); setSlots(null); }} className={input}>{[30, 60, 120, 240, 480].map((m) => <option key={m} value={m}>{m < 60 ? `${m} min` : `${m / 60} h`}</option>)}</select></label>
        </div>
        <div className="md:col-span-2">
          <button type="button" className="btn-secondary btn-sm" onClick={() => void suggest()}>Find a free slot</button>
          {slots && (slots.ruleUnreadable ? <p className="mt-2">This environment&apos;s change window rule can&apos;t be read.</p> : slots.slots.length === 0 ? <p className="mt-2">No free slot of that length in the next 14 days.</p>
            : <div className="mt-2 flex flex-wrap gap-2">{[...(slots.quietest ? [{ ...slots.quietest, quiet: true }] : []), ...slots.slots.map((s) => ({ ...s, quiet: false }))].map((s) =>
              <button key={`${s.start}${s.quiet}`} type="button" title={s.failureNote ?? undefined} className="btn-secondary btn-sm" onClick={() => set({ start: toLocalInput(s.start) })}>{shortTime(s.start)}{s.quiet ? " · fewest failures" : ""}</button>)}</div>)}
        </div>
        <label className="block">Repository (optional)<input value={f.repositoryFullName} onChange={(e) => set({ repositoryFullName: e.target.value })} placeholder="acme/web" className={`${input} font-mono`} /></label>
        <label className="block">Commit (optional)<input value={f.commitSha} onChange={(e) => set({ commitSha: e.target.value })} placeholder="3f9c2ab" className={`${input} font-mono`} /></label>
        <label className="block">How you&apos;ll check it worked<textarea rows={2} maxLength={4000} value={f.testPlan} onChange={(e) => set({ testPlan: e.target.value })} className={input} /></label>
        <label className="block">How you&apos;ll roll it back<textarea rows={2} maxLength={4000} value={f.rollbackPlan} onChange={(e) => set({ rollbackPlan: e.target.value })} className={input} /></label>
      </div>
      {error && <p role="alert" className="text-red-300">{error}</p>}
      <div className="flex gap-2"><button type="submit" className="btn-primary btn-sm" disabled={busy}>Raise change ticket</button><button type="button" className="btn-secondary btn-sm" onClick={() => onDone(null)}>Cancel</button></div>
    </form>
  );
}

/** Book a change from the calendar: the same form, opened at a chosen environment and start. */
export function BookChangeForm({ environmentId, start, onDone }: { environmentId: string; start: string; onDone: (key: string | null) => void }) {
  const [list, setList] = useState<TicketList | null>(null);
  const [error, setError] = useState<string>();
  useEffect(() => { void desktopClient.getChangeTickets().then((r) => { if (r.ok) setList(r.data); else setError(ticketError(r.error, "Change tickets couldn't be read. Try again.")); }); }, []);
  if (error) return <p role="status" className="text-xs text-zinc-300">{error}</p>;
  if (!list) return <p className="text-xs text-zinc-500">Loading…</p>;
  return <NewTicket list={list} prefill={{ environmentId, start }} onDone={onDone} />;
}
