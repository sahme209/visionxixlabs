/**
 * Settings → Audit → Scheduled evidence delivery: the same schedules as the cockpit's Audit & security → Evidence for auditors.
 * Anyone who can read audit evidence sees schedules and saves delivered packs; owners and admins add,
 * pause, run and remove them. The server rechecks the role and records every change in the audit log.
 */
import { Notice } from "./Notice";
import { useCallback, useEffect, useState } from "react";
import { desktopClient } from "../lib/desktopClient";
import {
  EVIDENCE_CADENCES, EVIDENCE_CADENCE_LABELS, EVIDENCE_FRAMEWORKS, EVIDENCE_FRAMEWORK_LABELS, deliveryErrorText, evidenceScheduleErrorText,
  type EvidenceCadence, type EvidenceDeliveryView, type EvidenceFramework, type EvidenceScheduleView,
} from "../../../lib/compliance/evidenceScheduleShared";
import { SetupAssist } from "./SetupAssist";
import type { SetupValues } from "../../../lib/setupAssist/setupAssist";

type Data = { schedules: EvidenceScheduleView[]; deliveries: EvidenceDeliveryView[]; destinations: string[] };
type Loaded = { ok: true; data: Data } | { ok: false; error: string };
const field = "mt-1 block w-full rounded-md border border-white/10 bg-black/30 px-2 py-1.5 text-xs text-zinc-100";
const button = "btn-secondary text-xs";
const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString() : "never");
const STATUS = { delivered: "Delivered to bucket", stored: "Kept in V19", failed: "Failed" } as const;

export function EvidenceSchedulesPanel({ canManage }: { canManage: boolean }) {
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [note, setNote] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const [name, setName] = useState("");
  const [framework, setFramework] = useState<EvidenceFramework>("dora");
  const [cadence, setCadence] = useState<EvidenceCadence>("quarterly");
  const [destination, setDestination] = useState("");

  const apply = useCallback((r: Loaded) => setLoaded(r), []);
  const fetchList = useCallback(async (): Promise<Loaded> => { try { return await desktopClient.listEvidenceSchedules(); } catch { return { ok: false, error: "unavailable" }; } }, []);
  useEffect(() => { void fetchList().then(apply); }, [fetchList, apply]);

  async function act(label: string, body: Record<string, unknown>, success: (data: unknown) => string) {
    setBusy(label); setNote(null);
    const r = await desktopClient.evidenceScheduleAction(body).catch(() => ({ ok: false as const, error: "unavailable" }));
    if (r.ok) { setNote({ tone: "ok", text: success(r.data) }); apply(await fetchList()); }
    else setNote({ tone: "error", text: evidenceScheduleErrorText(r.error) });
    setBusy(null);
  }

  async function save(d: EvidenceDeliveryView) {
    setBusy(`save:${d.id}`);
    const r = await desktopClient.downloadEvidenceDelivery(d.id).catch(() => ({ ok: false as const, error: "unavailable" }));
    setBusy(null);
    if (!r.ok) { setNote({ tone: "error", text: evidenceScheduleErrorText(r.error) }); return; }
    const url = URL.createObjectURL(new Blob([JSON.stringify(r.data, null, 2)], { type: "application/json" }));
    const a = document.createElement("a");
    a.href = url; a.download = `v19-evidence-${d.framework}-${d.from.slice(0, 10)}_${d.to.slice(0, 10)}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  return <section aria-labelledby="desktop-evidence-schedules" className="rounded-xl border border-white/8 p-4">
    <h3 id="desktop-evidence-schedules" className="text-sm font-medium text-zinc-100">Scheduled evidence delivery</h3>
    <p className="mt-1 max-w-2xl text-xs leading-5 text-zinc-400">Build the regulator evidence pack for every finished month, quarter or year.</p>
    <details className="craft-how"><summary>How it works</summary><p>Each pack is signed with V19&apos;s published key, kept here and, if you pick a bucket audit stream, written to your own S3, Azure Blob or Google Cloud Storage bucket. Coverage is measured, not certified.</p></details>
    {!loaded && <p role="status" className="craft-loading mt-2">Loading schedules…</p>}
    {loaded && !loaded.ok && (loaded.error === "audit_access_required"
      ? <p className="craft-empty-line mt-2">Only people who can read audit evidence can see evidence schedules.</p>
      : <Notice className="mt-2" onRetry={() => { setLoaded(null); void fetchList().then(apply); }}>Couldn't load evidence schedules.</Notice>)}
    {loaded?.ok && <>
      {loaded.data.schedules.length === 0 && <p className="craft-empty-line mt-3">No schedules yet.</p>}
      {loaded.data.schedules.length > 0 && <ul className="mt-3 space-y-2">
        {loaded.data.schedules.map((s) => <li key={s.id} className="rounded-lg border border-white/8 bg-black/15 p-3 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-zinc-100">{s.name}</span>
            <span className="text-zinc-400">{EVIDENCE_FRAMEWORK_LABELS[s.framework]} · {EVIDENCE_CADENCE_LABELS[s.cadence].toLowerCase()}</span>
            <span className={s.enabled ? "text-emerald-300" : "text-zinc-500"}>{s.enabled ? "On" : "Paused"}</span>
          </div>
          <p className="mt-1 text-zinc-400">{s.destinationStream ? `Writes to stream ${s.destinationStream}` : "Kept in V19 only"} · next pack {s.enabled ? when(s.nextRunAt) : "when resumed"}</p>
          {s.lastError && <p className="mt-1 text-amber-300">{deliveryErrorText(s.lastError)}</p>}
          {canManage && <div className="mt-2 flex flex-wrap gap-2">
            <button type="button" className={button} disabled={busy !== null} onClick={() => void act(`run:${s.id}`, { action: "run", scheduleId: s.id }, (d) => { const v = d as EvidenceDeliveryView; return `Pack for ${v.period}: ${STATUS[v.status] ?? v.status}.`; })}>{busy === `run:${s.id}` ? "Building…" : "Deliver last period now"}</button>
            <button type="button" className={button} disabled={busy !== null} onClick={() => void act(`toggle:${s.id}`, { action: s.enabled ? "pause" : "resume", scheduleId: s.id }, () => s.enabled ? `${s.name} paused.` : `${s.name} resumed. Missed periods are not back-filled.`)}>{s.enabled ? "Pause" : "Resume"}</button>
            <button type="button" className={button} disabled={busy !== null} onClick={() => { if (window.confirm(`Remove the schedule ${s.name}? Packs already delivered stay downloadable.`)) void act(`remove:${s.id}`, { action: "remove", scheduleId: s.id }, () => `${s.name} removed.`); }}>Remove</button>
          </div>}
        </li>)}
      </ul>}

      {canManage && <form className="mt-3 grid max-w-2xl gap-2 sm:grid-cols-2" onSubmit={(e) => {
        e.preventDefault();
        void act("create", { action: "create", name, framework, cadence, destinationStream: destination || null }, () => { setName(""); return `${name.trim()} saved. The first pack is built one hour into the next period.`; });
      }}>
        <SetupAssist task="evidence_schedule" className="sm:col-span-2" onApply={(v: SetupValues) => {
          if (typeof v.name === "string") setName(v.name);
          if ((EVIDENCE_FRAMEWORKS as readonly unknown[]).includes(v.framework)) setFramework(v.framework as EvidenceFramework);
          if ((EVIDENCE_CADENCES as readonly unknown[]).includes(v.cadence)) setCadence(v.cadence as EvidenceCadence);
          if (typeof v.destinationStream === "string" && loaded.data.destinations.includes(v.destinationStream)) setDestination(v.destinationStream);
        }} options={{
          framework: EVIDENCE_FRAMEWORKS.map((f) => ({ value: f, label: EVIDENCE_FRAMEWORK_LABELS[f] })),
          cadence: EVIDENCE_CADENCES.map((c) => ({ value: c, label: EVIDENCE_CADENCE_LABELS[c] })),
          destinationStream: loaded.data.destinations.map((d) => ({ value: d, label: d })),
        }} />
        <label className="text-xs text-zinc-400">Name<input className={field} value={name} onChange={(e) => setName(e.target.value)} maxLength={80} placeholder="Quarterly DORA pack" required /></label>
        <label className="text-xs text-zinc-400">Framework<select className={field} value={framework} onChange={(e) => setFramework(e.target.value as EvidenceFramework)}>{EVIDENCE_FRAMEWORKS.map((f) => <option key={f} value={f}>{EVIDENCE_FRAMEWORK_LABELS[f]}</option>)}</select></label>
        <label className="text-xs text-zinc-400">How often<select className={field} value={cadence} onChange={(e) => setCadence(e.target.value as EvidenceCadence)}>{EVIDENCE_CADENCES.map((c) => <option key={c} value={c}>{EVIDENCE_CADENCE_LABELS[c]}</option>)}</select></label>
        <label className="text-xs text-zinc-400">Also write to<select className={field} value={destination} onChange={(e) => setDestination(e.target.value)}><option value="">Keep in V19 only</option>{loaded.data.destinations.map((d) => <option key={d} value={d}>{d}</option>)}</select></label>
        <div className="sm:col-span-2"><button type="submit" className="btn-primary text-xs" disabled={busy !== null}>{busy === "create" ? "Saving…" : "Save schedule"}</button></div>
      </form>}

      {loaded.data.deliveries.length > 0 && <ul className="mt-3 space-y-1 text-xs" aria-label="Recent deliveries">
        {loaded.data.deliveries.map((d) => <li key={d.id} className="flex flex-wrap items-center gap-2">
          <span className="text-zinc-200">{d.scheduleName}</span>
          <span className="text-zinc-400">{d.period}</span>
          <span className={d.status === "failed" ? "text-rose-300" : d.error ? "text-amber-300" : "text-zinc-300"} title={deliveryErrorText(d.error)}>{STATUS[d.status]}{d.signed ? " · signed" : ""}</span>
          {d.status !== "failed" && <button type="button" className="text-zinc-200 underline underline-offset-2" disabled={busy !== null} onClick={() => void save(d)}>Save pack</button>}
        </li>)}
      </ul>}
    </>}
    {note && (note.tone === "error" ? <Notice className="mt-2">{note.text}</Notice> : <p role="status" className="mt-2 text-xs text-zinc-300">{note.text}</p>)}
  </section>;
}
