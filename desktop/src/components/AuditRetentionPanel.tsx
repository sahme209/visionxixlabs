import { useCallback, useEffect, useState } from "react";
import { desktopClient, type RetentionViewData } from "../lib/desktopClient";
import { Notice } from "./Notice";
import { RETENTION_CHOICES, RETENTION_COOLING_OFF_DAYS, retentionErrorText, retentionPeriodText, retentionStopText } from "../../../lib/audit/retentionShared";

const day = (iso: string | null) => (iso ? new Intl.DateTimeFormat("en", { dateStyle: "medium", timeZone: "UTC" }).format(new Date(iso)) : null);
const field = "mt-1 block w-full rounded-md border border-white/10 bg-black/30 px-2 py-1 text-[12px] text-zinc-100";
const btn = "rounded-md border border-white/10 px-2.5 py-1 text-[12px] text-zinc-200 hover:bg-white/6 disabled:opacity-50";

/**
 * Audit retention and legal holds in Settings → Audit. Same rules as the cockpit: owners set the
 * retention period and release holds; owners and admins place holds; the server rechecks every change.
 */
export function AuditRetentionPanel({ role }: { role: string | null | undefined }) {
  const isOwner = role === "owner";
  const canPlaceHold = role === "owner" || role === "admin";
  const [view, setView] = useState<RetentionViewData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [accessOnly, setAccessOnly] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [days, setDays] = useState("keep");
  const [requireStreamed, setRequireStreamed] = useState(true);
  const [hold, setHold] = useState({ name: "", matter: "", reason: "", fromDate: "", toDate: "" });
  const [release, setRelease] = useState<{ id: string; note: string } | null>(null);

  const apply = useCallback((r: Awaited<ReturnType<typeof desktopClient.getAuditRetention>>) => {
    if (!r.ok) { setAccessOnly(r.error === "audit_access_required"); setError(r.error === "audit_access_required" ? "Retention is visible to owners, admins, security reviewers and read-only members." : "Retention settings couldn't be loaded."); return; }
    setError(null); setAccessOnly(false); setView(r.data);
    const p = r.data.policy;
    setDays(p.pendingRetentionDays !== null ? String(p.pendingRetentionDays) : p.retentionDays === null ? "keep" : String(p.retentionDays));
    setRequireStreamed(p.requireStreamed);
  }, []);
  const fetchRetention = useCallback(async (): Promise<Awaited<ReturnType<typeof desktopClient.getAuditRetention>>> => {
    try { return await desktopClient.getAuditRetention(); } catch { return { ok: false, error: "unavailable" } as Awaited<ReturnType<typeof desktopClient.getAuditRetention>>; }
  }, []);
  const load = useCallback(async () => apply(await fetchRetention()), [apply, fetchRetention]);
  useEffect(() => { void fetchRetention().then(apply); }, [apply, fetchRetention]);

  async function act(body: Record<string, unknown>, success: string): Promise<boolean> {
    setBusy(true); setNote(null);
    const r = await desktopClient.auditRetentionAction(body);
    setBusy(false);
    if (!r.ok) { setNote(retentionErrorText(r.error)); return false; }
    const applied = (r.data as { applied?: string } | null)?.applied;
    setNote(applied === "after_cooling_off" ? `Saved. The shorter period starts in ${RETENTION_COOLING_OFF_DAYS} days.` : applied === "unchanged" ? "Nothing changed." : success);
    await load();
    return true;
  }

  const active = view?.holds.filter((h) => h.active) ?? [];
  const p = view?.policy;
  return (
    <section aria-label="Retention and legal holds" className="mb-6 rounded-lg border border-white/8 p-4 text-[12px]">
      <h3 className="text-[13px] text-zinc-200">Retention and legal holds</h3>
      <p className="mt-1 text-zinc-500">V19 keeps all audit history unless an owner sets a retention period. Old history is then removed hourly in whole sealed windows; each removal is signed, so the seal chain still checks out. A legal hold keeps its date range regardless.</p>
      {error && <Notice className="mt-3" tone={accessOnly ? "warning" : "danger"} busy={retrying} onRetry={accessOnly ? undefined : () => { setRetrying(true); void load().finally(() => setRetrying(false)); }}>{error}</Notice>}
      {view && p && (
        <div role="status" className="mt-2 space-y-1 text-zinc-400">
          <p className="text-zinc-200">{p.retentionDays === null ? "Keeping everything." : `Keeping ${retentionPeriodText(p.retentionDays)}.`} {view.activeHoldCount} active legal hold{view.activeHoldCount === 1 ? "" : "s"}. {view.seals.purged} of {view.seals.total} sealed windows removed.</p>
          {p.pendingRetentionDays !== null && <p className="text-amber-200">Changing to {retentionPeriodText(p.pendingRetentionDays)} on {day(p.pendingEffectiveAt)} (cooling-off).</p>}
          {p.retentionDays !== null && <p>{view.next.windows > 0 ? `The next run would remove ${view.next.windows} window${view.next.windows === 1 ? "" : "s"} older than ${day(view.next.cutoff)}.` : retentionStopText(view.next.stoppedBy)}</p>}
        </div>
      )}
      {view && isOwner && (
        <form className="mt-3 flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); void act({ action: "policy", retentionDays: days === "keep" ? null : Number(days), requireStreamed }, "Saved."); }}>
          <label className="text-zinc-400">Keep audit history for
            <select value={days} onChange={(e) => setDays(e.target.value)} className={field}>
              {RETENTION_CHOICES.map((c) => <option key={String(c.days)} value={c.days === null ? "keep" : String(c.days)}>{c.label}</option>)}
            </select>
          </label>
          <label className="flex items-center gap-1.5 pb-1 text-zinc-400"><input type="checkbox" checked={requireStreamed} onChange={(e) => setRequireStreamed(e.target.checked)} /> Only remove streamed history</label>
          <button type="submit" disabled={busy} className={btn}>Save retention</button>
        </form>
      )}
      {view && (
        <div className="mt-3">
          <p className="text-zinc-300">Legal holds</p>
          {active.length === 0 && <p className="craft-empty-line">No active legal holds.</p>}
          <ul className="mt-1 space-y-1.5">
            {active.map((h) => (
              <li key={h.id} className="rounded-md border border-white/8 p-2">
                <p className="text-zinc-200">{h.name}{h.matter ? ` · ${h.matter}` : ""}</p>
                <p className="text-zinc-500">{h.fromDate ? `From ${day(h.fromDate)}` : "From the beginning"} {h.toDate ? `to ${day(h.toDate)}` : "onwards"}. {h.reason}</p>
                {isOwner && (release?.id === h.id ? (
                  <form className="mt-1 flex items-end gap-2" onSubmit={(e) => { e.preventDefault(); void act({ action: "release", holdId: h.id, note: release.note }, "Hold released.").then((done) => { if (done) setRelease(null); }); }}>
                    <label className="flex-1 text-zinc-400">Why release it?<input required maxLength={1000} value={release.note} onChange={(e) => setRelease({ id: h.id, note: e.target.value })} className={field} /></label>
                    <button type="submit" disabled={busy} className={btn}>Release</button>
                  </form>
                ) : <button type="button" className={`${btn} mt-1`} onClick={() => setRelease({ id: h.id, note: "" })}>Release…</button>)}
              </li>
            ))}
          </ul>
          {canPlaceHold && (
            <form className="mt-2 grid grid-cols-2 gap-2" onSubmit={(e) => { e.preventDefault(); void act({ action: "hold", ...hold }, "Legal hold placed.").then((done) => { if (done) setHold({ name: "", matter: "", reason: "", fromDate: "", toDate: "" }); }); }}>
              <label className="text-zinc-400">Hold name<input required maxLength={120} value={hold.name} onChange={(e) => setHold({ ...hold, name: e.target.value })} className={field} /></label>
              <label className="text-zinc-400">Matter (optional)<input maxLength={120} value={hold.matter} onChange={(e) => setHold({ ...hold, matter: e.target.value })} className={field} /></label>
              <label className="text-zinc-400">From (optional)<input type="date" value={hold.fromDate} onChange={(e) => setHold({ ...hold, fromDate: e.target.value })} className={field} /></label>
              <label className="text-zinc-400">To (optional)<input type="date" value={hold.toDate} onChange={(e) => setHold({ ...hold, toDate: e.target.value })} className={field} /></label>
              <label className="col-span-2 text-zinc-400">Reason<input required maxLength={1000} value={hold.reason} onChange={(e) => setHold({ ...hold, reason: e.target.value })} className={field} /></label>
              <div className="col-span-2"><button type="submit" disabled={busy} className={btn}>Place legal hold</button></div>
            </form>
          )}
        </div>
      )}
      {note && <p role="status" className="mt-2 text-zinc-300">{note}</p>}
    </section>
  );
}
