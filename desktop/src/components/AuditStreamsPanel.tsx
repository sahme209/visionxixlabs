/**
 * Settings → Audit → Audit streams (SIEM): the same streams as the cockpit's Audit & security page, for
 * owners and admins. List each stream's health, send a test event, turn it off or on, remove it, or add
 * one. The server rechecks the role and records every change and test in the audit log.
 */
import { Notice } from "./Notice";
import { plainError } from "../lib/errorMessages";
import { useCallback, useEffect, useState } from "react";
import { desktopClient, type AuditStreamView } from "../lib/desktopClient";
import { STREAM_FORM_FIELDS, STREAM_FORM_KINDS, buildStreamBody, streamToggleBody, type StreamFormKind } from "../../../lib/audit/auditStreamForm";

type Kinds = Record<string, { label: string; status: "standard" | "preview"; note: string }>;
const field = "mt-1 block w-full rounded-md border border-white/10 bg-black/30 px-2 py-1.5 text-xs text-zinc-100";
const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString() : "never");

export function AuditStreamsPanel({ canManage }: { canManage: boolean }) {
  const [streams, setStreams] = useState<AuditStreamView[] | null>(null);
  const [kinds, setKinds] = useState<Kinds>({});
  const [sites, setSites] = useState<string[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [note, setNote] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const [kind, setKind] = useState<StreamFormKind>("http");
  const [name, setName] = useState("");
  const [values, setValues] = useState<Record<string, string>>({});
  const [backfill, setBackfill] = useState(0);

  const load = useCallback(async () => {
    const r = await desktopClient.listAuditStreams();
    if (!r.ok) { setLoadError(r.error); return; }
    setLoadError(null); setStreams(r.data.streams); setKinds(r.data.kinds); setSites(r.data.datadogSites);
  }, []);
  useEffect(() => { if (canManage) void load(); }, [canManage, load]);
  if (!canManage) return null;

  async function act<T>(label: string, run: () => Promise<{ ok: true; data: T } | { ok: false; error: string }>, success: string) {
    setBusy(label); setNote(null);
    try {
      const r = await run();
      if (r.ok) { setNote({ tone: "ok", text: success }); await load(); }
      else setNote({ tone: "error", text: plainError(r.error, "That change didn't go through. Try again shortly.") });
    } catch { setNote({ tone: "error", text: "Audit streams are unavailable right now. Try again shortly." }); }
    finally { setBusy(null); }
  }

  return <section aria-labelledby="desktop-audit-streams" className="rounded-xl border border-white/8 p-4">
    <h3 id="desktop-audit-streams" className="text-sm font-medium text-zinc-100">Audit streams (SIEM)</h3>
    <p className="mt-1 max-w-2xl text-xs leading-5 text-zinc-400">Send every audit event to your security tools as it happens, in order, resumed from the last accepted event after any outage.</p>
    <details className="craft-how"><summary>How it works</summary><p>Preview destinations follow the vendor&apos;s published API but V19 has not yet delivered to a live account of that product, so send a test event first.</p></details>
    {loadError && <Notice className="mt-2" onRetry={() => { setLoadError(null); void load(); }}>Couldn&apos;t load audit streams.</Notice>}
    {!streams && !loadError && <p role="status" className="craft-loading mt-2">Loading streams…</p>}
    {streams && streams.length === 0 && <p className="craft-empty-line mt-3">No audit streams yet.</p>}
    {streams && streams.length > 0 && <ul className="mt-3 space-y-2">
      {streams.map((s) => <li key={s.name} className="rounded-lg border border-white/8 bg-black/15 p-3 text-xs">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-zinc-100">{s.name}</span>
          <span className="text-zinc-400">{s.label ?? s.kind}</span>
          {s.verification === "preview" && <span className="rounded-full border border-white/10 px-2 py-0.5 text-[12px] text-amber-200" title={kinds[s.kind]?.note}>Preview</span>}
          <span className={!s.enabled ? "text-zinc-500" : s.consecutiveFailures ? "text-amber-300" : "text-emerald-300"}>{!s.enabled ? "Off" : s.consecutiveFailures ? `Failing (${s.lastError ?? "error"}), retrying` : "Delivering"}</span>
        </div>
        <p className="mt-1 break-all font-mono text-[12px] text-zinc-500">{s.kind === "datadog" ? `Datadog ${s.site}` : s.url}</p>
        <p className="mt-1 text-zinc-400">{s.deliveredCount.toLocaleString()} delivered · through {when(s.deliveredThrough)} · last send {when(s.lastDeliveredAt)}</p>
        {s.subject && <p className="mt-1 text-zinc-400">Trust issuer <span className="font-mono">{s.issuer}</span> for subject <span className="font-mono">{s.subject}</span>.</p>}
        <div className="mt-2 flex flex-wrap gap-2">
          <button type="button" className="btn-secondary" disabled={busy !== null} onClick={() => void act(`test:${s.name}`, () => desktopClient.testAuditStream(s.name), `${s.name} accepted a test event (action audit_stream.test). Check that it arrived in your SIEM.`)}>{busy === `test:${s.name}` ? "Sending…" : "Send test event"}</button>
          <button type="button" className="btn-secondary" disabled={busy !== null} onClick={() => void act(`toggle:${s.name}`, () => desktopClient.saveAuditStream(streamToggleBody(s, !s.enabled)), `${s.name} turned ${s.enabled ? "off" : "on"}. This is recorded in the audit log.`)}>{s.enabled ? "Turn off" : "Turn on"}</button>
          <button type="button" className="btn-secondary" disabled={busy !== null} onClick={() => { if (window.confirm(`Remove the audit stream ${s.name}? Events stop going to this destination.`)) void act(`remove:${s.name}`, () => desktopClient.removeAuditStream(s.name), `${s.name} removed.`); }}>Remove</button>
        </div>
      </li>)}
    </ul>}
    {streams && <form className="mt-4 grid max-w-2xl gap-3 sm:grid-cols-2" onSubmit={(e) => {
      e.preventDefault();
      const built = buildStreamBody(kind, name, values, backfill);
      if (!built.ok) { setNote({ tone: "error", text: built.error }); return; }
      const saved = name.trim();
      void act("create", () => desktopClient.saveAuditStream(built.body), `${saved} saved. Events start arriving within about five minutes.`).then(() => { setName(""); setValues({}); });
    }}>
      <p className="text-xs font-medium text-zinc-200 sm:col-span-2">Add a stream</p>
      <label className="text-xs text-zinc-400">Destination
        <select className={field} value={kind} onChange={(e) => { setKind(e.target.value as StreamFormKind); setValues({}); }}>
          {STREAM_FORM_KINDS.map((k) => <option key={k} value={k}>{kinds[k]?.label ?? k}{kinds[k]?.status === "preview" ? " (preview)" : ""}</option>)}
        </select>
      </label>
      <label className="text-xs text-zinc-400">Name
        <input className={field} value={name} maxLength={60} placeholder="security-siem" onChange={(e) => setName(e.target.value)} />
      </label>
      <p className="text-[12px] leading-5 text-zinc-500 sm:col-span-2">{kinds[kind]?.note}</p>
      {STREAM_FORM_FIELDS[kind].map((f) => <label key={f.key} className="text-xs text-zinc-400">{f.label}{f.optional ? " (optional)" : ""}
        {f.key === "site"
          ? <select className={field} value={values.site ?? ""} onChange={(e) => setValues({ ...values, site: e.target.value })}><option value="">Choose a site</option>{sites.map((site) => <option key={site} value={site}>{site}</option>)}</select>
          : <input className={field} type={f.secret ? "password" : "text"} autoComplete="off" spellCheck={false} placeholder={f.placeholder} value={values[f.key] ?? ""} onChange={(e) => setValues({ ...values, [f.key]: e.target.value })} />}
        {f.hint && <span className="mt-1 block text-[12px] text-zinc-500">{f.hint}</span>}
      </label>)}
      <label className="text-xs text-zinc-400">Also send past events
        <select className={field} value={backfill} onChange={(e) => setBackfill(Number(e.target.value))}><option value={0}>No, new events only</option><option value={1}>Last day</option><option value={7}>Last 7 days</option><option value={30}>Last 30 days</option></select>
      </label>
      <div className="flex items-end sm:col-span-2"><button type="submit" className="btn-primary" disabled={busy !== null}>{busy === "create" ? "Saving…" : "Save stream"}</button></div>
    </form>}
    {note && (note.tone === "error" ? <Notice className="mt-3">{note.text}</Notice> : <p role="status" className="mt-3 text-xs text-zinc-300">{note.text}</p>)}
  </section>;
}
