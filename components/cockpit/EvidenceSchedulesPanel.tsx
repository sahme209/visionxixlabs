"use client";

/**
 * Scheduled evidence delivery on the cockpit's Insights page: regulator packs built for every finished
 * month, quarter or year, signed with V19's published key, kept in V19 and (optionally) written to the
 * workspace's own bucket through an object-storage audit stream. Owners and admins manage schedules;
 * the API rechecks every action.
 */
import { useCallback, useEffect, useState, type ReactNode } from "react";
import {
  EVIDENCE_CADENCES, EVIDENCE_CADENCE_LABELS, EVIDENCE_FRAMEWORKS, EVIDENCE_FRAMEWORK_LABELS, deliveryErrorText, evidenceScheduleErrorText,
  type EvidenceCadence, type EvidenceDeliveryView, type EvidenceFramework, type EvidenceScheduleView,
} from "@/lib/compliance/evidenceScheduleShared";
import { SetupAssist } from "./SetupAssist";
import type { SetupValues } from "@/lib/setupAssist/setupAssist";

type Listing = { ok: true; data: { schedules: EvidenceScheduleView[]; deliveries: EvidenceDeliveryView[]; destinations: string[] } } | { ok: false; error: string };
const ENDPOINT = "/api/control/evidence-schedules";
const input = "mt-1 block w-full rounded-lg border border-white/10 bg-black/30 px-3 py-2 text-sm text-zinc-100 focus-visible:outline-2 focus-visible:outline-zinc-300";
const button = "inline-flex min-h-8 items-center rounded-lg border border-white/12 px-3 text-xs text-zinc-200 hover:bg-white/5 disabled:opacity-40";
const when = (iso: string | null) => (iso ? new Intl.DateTimeFormat("en", { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" }).format(new Date(iso)) + " UTC" : "never");
const STATUS = { delivered: "Delivered to bucket", stored: "Kept in V19", failed: "Failed" } as const;

async function fetchListing(): Promise<Listing> {
  const res = await fetch(ENDPOINT, { cache: "no-store" }).catch(() => null);
  return (await res?.json().catch(() => null)) ?? { ok: false, error: "unavailable" };
}
async function post(body: Record<string, unknown>): Promise<Record<string, unknown>> {
  const res = await fetch(ENDPOINT, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), cache: "no-store" }).catch(() => null);
  return (await res?.json().catch(() => null)) ?? { ok: false, error: "unavailable" };
}

export function EvidenceSchedulesPanel() {
  const [listing, setListing] = useState<Listing | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [note, setNote] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const [name, setName] = useState("");
  const [framework, setFramework] = useState<EvidenceFramework>("dora");
  const [cadence, setCadence] = useState<EvidenceCadence>("quarterly");
  const [destination, setDestination] = useState("");

  const apply = useCallback((l: Listing) => setListing(l), []);
  useEffect(() => { void fetchListing().then(apply); }, [apply]);

  async function act(label: string, body: Record<string, unknown>, success: (r: Record<string, unknown>) => string) {
    setBusy(label); setNote(null);
    const r = await post(body);
    if (r.ok) { setNote({ tone: "ok", text: success(r) }); apply(await fetchListing()); }
    else setNote({ tone: "error", text: evidenceScheduleErrorText(String(r.error ?? "")) });
    setBusy(null);
  }

  const shell = (children: ReactNode) => <section aria-labelledby="evidence-schedules-heading" className="mt-8">
    <h2 id="evidence-schedules-heading" className="text-base font-medium">Scheduled evidence delivery</h2>
    <p className="mt-2 max-w-2xl text-sm text-zinc-400">Build the regulator evidence pack for every finished month, quarter or year without anyone remembering to.</p>
      <details className="cockpit-how"><summary>How it works</summary><p>Each pack is signed with V19&apos;s published key (verify it at the issuer&apos;s JWKS), kept here for download and, if you pick one of your bucket audit streams, written to your own S3, Azure Blob or Google Cloud Storage bucket. Coverage is measured, not certified; your auditor decides.</p></details>
    {children}
  </section>;

  if (!listing) return shell(<p className="mt-4 text-xs text-zinc-500" aria-busy="true">Loading schedules…</p>);
  if (!listing.ok) return shell(<p role="alert" className="mt-4 text-xs text-rose-300">{listing.error === "audit_access_required" ? "Only people who can read audit evidence can see evidence schedules." : "Evidence schedules couldn't be loaded. Try again."}</p>);
  const { schedules, deliveries, destinations } = listing.data;

  return shell(<>
    {schedules.length === 0 ? <p className="cockpit-empty-line mt-4">No schedules yet.</p> : <ul className="mt-4 max-w-3xl divide-y divide-white/8 rounded-lg border border-white/8">
      {schedules.map((s) => <li key={s.id} className="p-3 text-xs">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm text-zinc-100">{s.name}</span>
          <span className="text-zinc-400">{EVIDENCE_FRAMEWORK_LABELS[s.framework]} · {EVIDENCE_CADENCE_LABELS[s.cadence].toLowerCase()}</span>
          <span className={s.enabled ? "text-emerald-300" : "text-zinc-500"}>{s.enabled ? "On" : "Paused"}</span>
        </div>
        <p className="mt-1 text-zinc-400">{s.destinationStream ? <>Writes to stream <span className="font-mono">{s.destinationStream}</span></> : "Kept in V19 only"} · next pack {s.enabled ? when(s.nextRunAt) : "when resumed"} · last {s.lastStatus ? `${STATUS[s.lastStatus as keyof typeof STATUS] ?? s.lastStatus} ${when(s.lastRunAt)}` : "never"}</p>
        {s.lastError && <p className="mt-1 text-amber-300">{deliveryErrorText(s.lastError)}</p>}
        <div className="mt-2 flex flex-wrap gap-2">
          <button type="button" className={button} disabled={busy !== null} onClick={() => void act(`run:${s.id}`, { action: "run", scheduleId: s.id }, (r) => { const d = (r.data ?? {}) as EvidenceDeliveryView; return `Pack for ${d.period} ${d.status === "failed" ? "failed" : STATUS[d.status]?.toLowerCase() ?? "built"}.`; })}>{busy === `run:${s.id}` ? "Building…" : "Deliver last period now"}</button>
          <button type="button" className={button} disabled={busy !== null} onClick={() => void act(`toggle:${s.id}`, { action: s.enabled ? "pause" : "resume", scheduleId: s.id }, () => s.enabled ? `${s.name} paused.` : `${s.name} resumed. Missed periods are not back-filled; use Deliver now for one.`)}>{s.enabled ? "Pause" : "Resume"}</button>
          <button type="button" className={button} disabled={busy !== null} onClick={() => { if (window.confirm(`Remove the schedule ${s.name}? Packs already delivered stay downloadable.`)) void act(`remove:${s.id}`, { action: "remove", scheduleId: s.id }, () => `${s.name} removed.`); }}>Remove</button>
        </div>
      </li>)}
    </ul>}

    <form className="mt-4 grid max-w-3xl gap-3 sm:grid-cols-2" onSubmit={(e) => {
      e.preventDefault();
      void act("create", { action: "create", name, framework, cadence, destinationStream: destination || null }, () => { setName(""); return `${name.trim()} saved. The first pack is built one hour into the next period.`; });
    }}>
      <h3 className="text-xs font-medium text-zinc-200 sm:col-span-2">Add a schedule</h3>
      <SetupAssist task="evidence_schedule" className="sm:col-span-2" onApply={(v: SetupValues) => {
        if (typeof v.name === "string") setName(v.name);
        if ((EVIDENCE_FRAMEWORKS as readonly unknown[]).includes(v.framework)) setFramework(v.framework as EvidenceFramework);
        if ((EVIDENCE_CADENCES as readonly unknown[]).includes(v.cadence)) setCadence(v.cadence as EvidenceCadence);
        if (typeof v.destinationStream === "string" && destinations.includes(v.destinationStream)) setDestination(v.destinationStream);
      }} options={{
        framework: EVIDENCE_FRAMEWORKS.map((f) => ({ value: f, label: EVIDENCE_FRAMEWORK_LABELS[f] })),
        cadence: EVIDENCE_CADENCES.map((c) => ({ value: c, label: EVIDENCE_CADENCE_LABELS[c] })),
        destinationStream: destinations.map((d) => ({ value: d, label: d })),
      }} />
      <label className="text-xs text-zinc-400">Name
        <input className={input} value={name} onChange={(e) => setName(e.target.value)} maxLength={80} placeholder="Quarterly DORA pack" required />
      </label>
      <label className="text-xs text-zinc-400">Framework
        <select className={input} value={framework} onChange={(e) => setFramework(e.target.value as EvidenceFramework)}>{EVIDENCE_FRAMEWORKS.map((f) => <option key={f} value={f}>{EVIDENCE_FRAMEWORK_LABELS[f]}</option>)}</select>
      </label>
      <label className="text-xs text-zinc-400">How often
        <select className={input} value={cadence} onChange={(e) => setCadence(e.target.value as EvidenceCadence)}>{EVIDENCE_CADENCES.map((c) => <option key={c} value={c}>{EVIDENCE_CADENCE_LABELS[c]}</option>)}</select>
      </label>
      <label className="text-xs text-zinc-400">Also write to
        <select className={input} value={destination} onChange={(e) => setDestination(e.target.value)}>
          <option value="">Keep in V19 only</option>
          {destinations.map((d) => <option key={d} value={d}>{d}</option>)}
        </select>
        {destinations.length === 0 && <span className="mt-1 block text-[12px] text-zinc-500">Add an S3, Azure Blob or Google Cloud Storage stream on Audit &amp; security to write packs to your bucket.</span>}
      </label>
      <div className="flex items-end sm:col-span-2"><button type="submit" disabled={busy !== null} className="cockpit-btn cockpit-btn-primary disabled:opacity-50">{busy === "create" ? "Saving…" : "Save schedule"}</button></div>
    </form>
    {note && <p role={note.tone === "error" ? "alert" : "status"} className={`mt-3 text-xs ${note.tone === "error" ? "text-rose-300" : "text-zinc-300"}`}>{note.text}</p>}

    {deliveries.length > 0 && <div className="mt-6 max-w-3xl overflow-x-auto">
      <h3 className="text-xs font-medium text-zinc-200">Recent deliveries</h3>
      <table className="mt-2 w-full text-left text-xs">
        <thead className="text-zinc-500"><tr><th className="py-1 pr-3 font-normal">Schedule</th><th className="py-1 pr-3 font-normal">Period</th><th className="py-1 pr-3 font-normal">Result</th><th className="py-1 pr-3 font-normal">Signed</th><th className="py-1 font-normal"><span className="sr-only">Download</span></th></tr></thead>
        <tbody className="divide-y divide-white/8">
          {deliveries.map((d) => <tr key={d.id}>
            <td className="py-1.5 pr-3 text-zinc-200">{d.scheduleName}</td>
            <td className="py-1.5 pr-3 text-zinc-400">{d.period}</td>
            <td className={`py-1.5 pr-3 ${d.status === "failed" ? "text-rose-300" : d.error ? "text-amber-300" : "text-zinc-300"}`} title={deliveryErrorText(d.error)}>{STATUS[d.status]}{d.trigger === "manual" ? " (run now)" : ""}</td>
            <td className="py-1.5 pr-3 text-zinc-400">{d.signed ? "Yes" : "No"}</td>
            <td className="py-1.5">{d.status !== "failed" && <a className="text-zinc-200 underline underline-offset-2" href={`${ENDPOINT}?deliveryId=${encodeURIComponent(d.id)}`}>Download</a>}</td>
          </tr>)}
        </tbody>
      </table>
    </div>}
  </>);
}
