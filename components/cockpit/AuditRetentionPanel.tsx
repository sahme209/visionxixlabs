"use client";

/**
 * Audit retention and legal holds on the cockpit's Audit & security page. Everyone who can read audit
 * evidence sees the policy and holds; owners set the retention period and release holds; owners and
 * admins place holds. The API rechecks every change against the person's membership role.
 */
import { useCallback, useEffect, useState } from "react";
import { RETENTION_CHOICES, RETENTION_COOLING_OFF_DAYS, retentionErrorText, retentionPeriodText, retentionStopText, type RetentionViewData } from "@/lib/audit/retentionShared";

const input = "mt-1 block w-full rounded-lg border border-white/10 bg-black/30 px-3 py-2 text-sm text-zinc-100 focus-visible:outline-2 focus-visible:outline-zinc-300";
const button = "inline-flex min-h-8 items-center rounded-lg border border-white/12 px-3 text-xs text-zinc-200 hover:bg-white/5 disabled:opacity-40";
const day = (iso: string | null) => (iso ? new Intl.DateTimeFormat("en", { dateStyle: "medium", timeZone: "UTC" }).format(new Date(iso)) : null);

async function call(method: "GET" | "POST", body?: unknown): Promise<{ ok: boolean; data?: unknown; error?: string }> {
  const res = await fetch("/api/control/audit-retention", { method, headers: body ? { "Content-Type": "application/json" } : undefined, body: body ? JSON.stringify(body) : undefined, cache: "no-store" });
  return res.json().catch(() => ({ ok: false, error: "unavailable" }));
}

export function AuditRetentionPanel({ isOwner, canPlaceHold }: { isOwner: boolean; canPlaceHold: boolean }) {
  const [view, setView] = useState<RetentionViewData | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const [days, setDays] = useState<string>("keep");
  const [requireStreamed, setRequireStreamed] = useState(true);
  const [hold, setHold] = useState({ name: "", matter: "", reason: "", fromDate: "", toDate: "" });
  const [releasing, setReleasing] = useState<{ id: string; note: string } | null>(null);

  const apply = useCallback((r: Awaited<ReturnType<typeof call>>) => {
    if (!r.ok) { setLoadError(true); return; }
    const v = r.data as RetentionViewData;
    setLoadError(false); setView(v);
    setDays(v.policy.pendingRetentionDays !== null ? String(v.policy.pendingRetentionDays) : v.policy.retentionDays === null ? "keep" : String(v.policy.retentionDays));
    setRequireStreamed(v.policy.requireStreamed);
  }, []);
  const load = useCallback(async () => apply(await call("GET")), [apply]);
  useEffect(() => { void call("GET").then(apply); }, [apply]);

  async function act(body: Record<string, unknown>, success: (data: unknown) => string) {
    setBusy(true); setNote(null);
    const r = await call("POST", body);
    setBusy(false);
    if (!r.ok) { setNote({ tone: "error", text: retentionErrorText(r.error ?? "") }); return false; }
    setNote({ tone: "ok", text: success(r.data) }); await load();
    return true;
  }

  if (loadError) return <section className="mt-6 rounded-xl border border-white/8 bg-[#111111] p-4"><h2 className="text-sm font-medium">Retention and legal holds</h2><p role="alert" className="mt-2 text-xs text-amber-300">Retention settings couldn&apos;t be loaded. Refresh to try again.</p></section>;
  if (!view) return null;
  const p = view.policy;
  const active = view.holds.filter((h) => h.active);
  const released = view.holds.filter((h) => !h.active).slice(0, 10);

  return (
    <section aria-labelledby="audit-retention-heading" className="mt-6 rounded-xl border border-white/8 bg-[#111111] p-4">
      <h2 id="audit-retention-heading" className="text-sm font-medium">Retention and legal holds</h2>
      <p className="mt-1 max-w-2xl text-xs leading-5 text-zinc-400">By default V19 keeps all audit history. If you set a retention period, history older than it is removed hourly in whole sealed windows, oldest first. Each removal is signed, so the seal chain still verifies and anyone can tell a removal from tampering. A legal hold keeps its date range no matter what.</p>

      <dl className="mt-4 grid gap-px overflow-hidden rounded-lg border border-white/8 bg-white/8 text-xs sm:grid-cols-4">
        <div className="bg-[#171717] p-3"><dt className="text-zinc-500">Retention</dt><dd className="mt-1 text-zinc-100">{p.retentionDays === null ? "Keep everything" : retentionPeriodText(p.retentionDays)}</dd></div>
        <div className="bg-[#171717] p-3"><dt className="text-zinc-500">Active legal holds</dt><dd className="mt-1 text-zinc-100 tabular-nums">{view.activeHoldCount}</dd></div>
        <div className="bg-[#171717] p-3"><dt className="text-zinc-500">History kept from</dt><dd className="mt-1 text-zinc-100">{view.seals.purged ? day(view.seals.oldestKeptFrom) ?? "—" : "the beginning"}</dd></div>
        <div className="bg-[#171717] p-3"><dt className="text-zinc-500">Sealed windows removed</dt><dd className="mt-1 text-zinc-100 tabular-nums">{view.seals.purged} of {view.seals.total}</dd></div>
      </dl>

      <div role="status" className="mt-3 space-y-1 text-xs text-zinc-400">
        {p.pendingRetentionDays !== null && <p className="text-amber-200">Changing to {retentionPeriodText(p.pendingRetentionDays)} on {day(p.pendingEffectiveAt)}. Shorter retention waits {RETENTION_COOLING_OFF_DAYS} days so it can&apos;t remove history the same day; an owner can cancel it before then by choosing a longer period.</p>}
        {p.retentionDays !== null && <p>{view.next.windows > 0 ? `The next run would remove ${view.next.windows} sealed window${view.next.windows === 1 ? "" : "s"} older than ${day(view.next.cutoff)}.` : retentionStopText(view.next.stoppedBy)}{view.next.held ? ` ${view.next.held} old window${view.next.held === 1 ? " is" : "s are"} kept by a legal hold.` : ""}</p>}
        {p.retentionDays !== null && view.next.windows > 0 && view.next.stoppedBy !== "done" && <p>{retentionStopText(view.next.stoppedBy)}</p>}
        {p.lastRunAt && <p>Last run {day(p.lastRunAt)}: removed {p.lastRunPurged} window{p.lastRunPurged === 1 ? "" : "s"}.</p>}
        {!view.signingKeyConfigured && p.retentionDays !== null && <p className="text-amber-200">{retentionStopText("signing_key_required")}</p>}
      </div>

      {isOwner && (
        <form className="mt-4 flex flex-wrap items-end gap-3" onSubmit={(e) => { e.preventDefault(); void act({ action: "policy", retentionDays: days === "keep" ? null : Number(days), requireStreamed }, (d) => (d as { applied: string }).applied === "after_cooling_off" ? `Saved. The shorter period starts in ${RETENTION_COOLING_OFF_DAYS} days.` : (d as { applied: string }).applied === "unchanged" ? "Nothing changed." : "Saved."); }}>
          <label className="text-xs text-zinc-400">Keep audit history for
            <select value={days} onChange={(e) => setDays(e.target.value)} className={input}>
              {RETENTION_CHOICES.map((c) => <option key={String(c.days)} value={c.days === null ? "keep" : String(c.days)}>{c.label}</option>)}
            </select>
          </label>
          <label className="flex items-center gap-2 pb-2 text-xs text-zinc-400"><input type="checkbox" checked={requireStreamed} onChange={(e) => setRequireStreamed(e.target.checked)} /> Only remove history an audit stream has delivered</label>
          <button type="submit" disabled={busy} className={button}>Save retention</button>
        </form>
      )}
      {!isOwner && <p className="mt-3 text-xs text-zinc-500">Only workspace owners can change the retention period or release a legal hold.</p>}

      <h3 className="mt-5 text-xs font-medium text-zinc-300">Legal holds</h3>
      {active.length === 0 ? <p className="mt-1 text-xs text-zinc-500">No active legal holds.</p> : (
        <ul className="mt-2 space-y-2">
          {active.map((h) => (
            <li key={h.id} className="rounded-lg border border-white/8 p-3 text-xs">
              <p className="text-zinc-100">{h.name}{h.matter ? <span className="text-zinc-500"> · {h.matter}</span> : null}</p>
              <p className="mt-1 text-zinc-400">Keeps {h.fromDate ? `from ${day(h.fromDate)}` : "from the beginning"} {h.toDate ? `to ${day(h.toDate)}` : "onwards, including new history"}. Placed {day(h.createdAt)}. {h.reason}</p>
              {isOwner && (releasing?.id === h.id ? (
                <form className="mt-2 flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); void act({ action: "release", holdId: h.id, note: releasing.note }, () => "Hold released. Retention applies to this range again.").then((done) => { if (done) setReleasing(null); }); }}>
                  <label className="min-w-64 flex-1 text-zinc-400">Why release it?<input value={releasing.note} onChange={(e) => setReleasing({ id: h.id, note: e.target.value })} className={input} maxLength={1000} required /></label>
                  <button type="submit" disabled={busy} className={button}>Release hold</button>
                  <button type="button" onClick={() => setReleasing(null)} className={button}>Cancel</button>
                </form>
              ) : <button type="button" onClick={() => setReleasing({ id: h.id, note: "" })} className={`${button} mt-2`}>Release…</button>)}
            </li>
          ))}
        </ul>
      )}

      {canPlaceHold && (
        <form className="mt-3 grid gap-2 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); void act({ action: "hold", ...hold }, () => "Legal hold placed. History in that range won't be removed.").then((done) => { if (done) setHold({ name: "", matter: "", reason: "", fromDate: "", toDate: "" }); }); }}>
          <label className="text-xs text-zinc-400">Hold name<input value={hold.name} onChange={(e) => setHold({ ...hold, name: e.target.value })} className={input} maxLength={120} required /></label>
          <label className="text-xs text-zinc-400">Matter or ticket (optional)<input value={hold.matter} onChange={(e) => setHold({ ...hold, matter: e.target.value })} className={input} maxLength={120} /></label>
          <label className="text-xs text-zinc-400">From (optional, blank keeps from the beginning)<input type="date" value={hold.fromDate} onChange={(e) => setHold({ ...hold, fromDate: e.target.value })} className={input} /></label>
          <label className="text-xs text-zinc-400">To (optional, blank keeps new history too)<input type="date" value={hold.toDate} onChange={(e) => setHold({ ...hold, toDate: e.target.value })} className={input} /></label>
          <label className="text-xs text-zinc-400 sm:col-span-2">Reason<input value={hold.reason} onChange={(e) => setHold({ ...hold, reason: e.target.value })} className={input} maxLength={1000} required /></label>
          <div className="sm:col-span-2"><button type="submit" disabled={busy} className={button}>Place legal hold</button></div>
        </form>
      )}

      {released.length > 0 && (
        <details className="mt-3 text-xs text-zinc-400"><summary className="cursor-pointer">Released holds ({released.length})</summary>
          <ul className="mt-2 space-y-1">{released.map((h) => <li key={h.id}>{h.name}: released {day(h.releasedAt)}. {h.releaseNote}</li>)}</ul>
        </details>
      )}
      {note && <p role={note.tone === "error" ? "alert" : "status"} className={`mt-3 text-xs ${note.tone === "error" ? "text-amber-300" : "text-zinc-300"}`}>{note.text}</p>}
    </section>
  );
}
