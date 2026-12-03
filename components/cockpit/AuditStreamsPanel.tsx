"use client";

/**
 * Audit streams (SIEM) on the cockpit's Audit & security page: list each stream with its health, send a
 * test event, turn it off or on, remove it, and add a new one. Owners and admins only (the API rechecks).
 */
import { useCallback, useEffect, useState } from "react";
import { STREAM_FORM_FIELDS, STREAM_FORM_KINDS, buildStreamBody, streamErrorText, streamToggleBody, type StreamFormKind } from "@/lib/audit/auditStreamForm";

type KindInfo = { label: string; status: "standard" | "preview"; note: string };
type Stream = { name: string; kind: string; url: string; site: string | null; config: unknown; enabled: boolean; label?: string; verification?: "standard" | "preview"; deliveredThrough: string; deliveredCount: number; consecutiveFailures: number; lastDeliveredAt: string | null; lastError: string | null; subject?: string; issuer?: string };
type Listing = { ok: true; data: Stream[]; kinds: Record<string, KindInfo>; datadogSites: string[] } | { ok: false; error: string; detail?: string };

const input = "mt-1 block w-full rounded-lg border border-white/10 bg-black/30 px-3 py-2 text-sm text-zinc-100 focus-visible:outline-2 focus-visible:outline-zinc-300";
const button = "inline-flex min-h-8 items-center rounded-lg border border-white/12 px-3 text-xs text-zinc-200 hover:bg-white/5 disabled:opacity-40";
const when = (iso: string | null) => (iso ? new Intl.DateTimeFormat("en", { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" }).format(new Date(iso)) + " UTC" : "never");

async function call(method: string, query = "", body?: unknown): Promise<Record<string, unknown>> {
  const res = await fetch(`/api/control/audit-streams${query}`, { method, headers: body ? { "Content-Type": "application/json" } : undefined, body: body ? JSON.stringify(body) : undefined, cache: "no-store" });
  return res.json().catch(() => ({ ok: false, error: "unavailable" }));
}

export function AuditStreamsPanel() {
  const [listing, setListing] = useState<Listing | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [note, setNote] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const [kind, setKind] = useState<StreamFormKind>("http");
  const [name, setName] = useState("");
  const [values, setValues] = useState<Record<string, string>>({});
  const [backfill, setBackfill] = useState(0);

  const load = useCallback(async () => { setListing((await call("GET")) as Listing); }, []);
  useEffect(() => { void load(); }, [load]);

  async function act(label: string, run: () => Promise<Record<string, unknown>>, success: (r: Record<string, unknown>) => string) {
    setBusy(label); setNote(null);
    try {
      const r = await run();
      if (r.ok) { setNote({ tone: "ok", text: success(r) }); await load(); }
      else setNote({ tone: "error", text: streamErrorText(r.error as string | undefined, r.detail as string | undefined) });
    } catch { setNote({ tone: "error", text: streamErrorText(undefined) }); }
    finally { setBusy(null); }
  }

  if (!listing) return <section className="mt-6 rounded-xl border border-white/8 bg-[#111111] p-4" aria-busy="true"><h2 className="text-sm font-medium">Audit streams (SIEM)</h2><p className="mt-2 text-xs text-zinc-500">Loading streams…</p></section>;
  if (!listing.ok) return <section className="mt-6 rounded-xl border border-white/8 bg-[#111111] p-4"><h2 className="text-sm font-medium">Audit streams (SIEM)</h2><p role="alert" className="mt-2 text-xs text-rose-300">{streamErrorText(listing.error, listing.detail)}</p></section>;
  const kinds = listing.kinds;

  return <section aria-labelledby="audit-streams-heading" className="mt-6 rounded-xl border border-white/8 bg-[#111111] p-4">
    <h2 id="audit-streams-heading" className="text-sm font-medium">Audit streams (SIEM)</h2>
    <p className="mt-1 max-w-3xl text-xs leading-5 text-zinc-400">Send every audit event to your security tools as it happens, in order: gate refusals, approvals, freezes, deployments, sign-ins and settings changes. Each stream resumes from the last event the destination accepted, so an outage never skips or duplicates events. Destinations marked Preview follow the vendor&apos;s published API but V19 has not yet delivered to a live account of that product; send a test event to confirm yours receives them.</p>

    {listing.data.length === 0 ? <p className="mt-4 text-xs text-zinc-500">No audit streams yet.</p> : <ul className="mt-4 divide-y divide-white/8 rounded-lg border border-white/8">
      {listing.data.map((s) => <li key={s.name} className="p-3 text-xs">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm text-zinc-100">{s.name}</span>
          <span className="text-zinc-400">{s.label ?? s.kind}</span>
          {s.verification === "preview" && <span className="rounded-full border border-amber-400/30 px-2 py-0.5 text-[11px] text-amber-200" title={kinds[s.kind]?.note}>Preview</span>}
          <span className={s.enabled ? (s.consecutiveFailures ? "text-amber-300" : "text-emerald-300") : "text-zinc-500"}>{!s.enabled ? "Off" : s.consecutiveFailures ? `Failing (${s.lastError ?? "error"}), retrying` : "Delivering"}</span>
        </div>
        <p className="mt-1 break-all font-mono text-[11px] text-zinc-500">{s.kind === "datadog" ? `Datadog ${s.site}` : s.url}</p>
        <p className="mt-1 text-zinc-400">{s.deliveredCount.toLocaleString()} events delivered · through {when(s.deliveredThrough)} · last send {when(s.lastDeliveredAt)}</p>
        {s.subject && <p className="mt-1 text-zinc-400">Trust V19&apos;s issuer <span className="font-mono">{s.issuer}</span> for subject <span className="font-mono">{s.subject}</span> in your cloud.</p>}
        <div className="mt-2 flex flex-wrap gap-2">
          <button type="button" className={button} disabled={busy !== null} onClick={() => void act(`test:${s.name}`, () => call("POST", `?action=test&name=${encodeURIComponent(s.name)}`), () => `${s.name} accepted a test event (action audit_stream.test). Check that it arrived in your SIEM.`)}>{busy === `test:${s.name}` ? "Sending…" : "Send test event"}</button>
          <button type="button" className={button} disabled={busy !== null} onClick={() => void act(`toggle:${s.name}`, () => call("PUT", "", streamToggleBody(s, !s.enabled)), () => `${s.name} turned ${s.enabled ? "off" : "on"}. This is recorded in the audit log.`)}>{s.enabled ? "Turn off" : "Turn on"}</button>
          <button type="button" className={button} disabled={busy !== null} onClick={() => { if (window.confirm(`Remove the audit stream ${s.name}? Events stop going to this destination.`)) void act(`remove:${s.name}`, () => call("DELETE", `?name=${encodeURIComponent(s.name)}`), () => `${s.name} removed.`); }}>Remove</button>
        </div>
      </li>)}
    </ul>}

    <form className="mt-4 grid max-w-3xl gap-3 sm:grid-cols-2" onSubmit={(e) => {
      e.preventDefault();
      const built = buildStreamBody(kind, name, values, backfill);
      if (!built.ok) { setNote({ tone: "error", text: built.error }); return; }
      void act("create", () => call("PUT", "", built.body), () => { setName(""); setValues({}); return `${name.trim()} saved. Events start arriving within about five minutes.`; });
    }}>
      <h3 className="text-xs font-medium text-zinc-200 sm:col-span-2">Add a stream</h3>
      <label className="text-xs text-zinc-400">Destination
        <select className={input} value={kind} onChange={(e) => { setKind(e.target.value as StreamFormKind); setValues({}); }}>
          {STREAM_FORM_KINDS.map((k) => <option key={k} value={k}>{kinds[k]?.label ?? k}{kinds[k]?.status === "preview" ? " (preview)" : ""}</option>)}
        </select>
      </label>
      <label className="text-xs text-zinc-400">Name
        <input className={input} value={name} onChange={(e) => setName(e.target.value)} maxLength={60} placeholder="security-siem" />
      </label>
      <p className="text-xs leading-5 text-zinc-500 sm:col-span-2">{kinds[kind]?.note}</p>
      {STREAM_FORM_FIELDS[kind].map((f) => <label key={f.key} className="text-xs text-zinc-400">{f.label}{f.optional ? " (optional)" : ""}
        {f.key === "site"
          ? <select className={input} value={values.site ?? ""} onChange={(e) => setValues({ ...values, site: e.target.value })}><option value="">Choose a site</option>{listing.datadogSites.map((site) => <option key={site} value={site}>{site}</option>)}</select>
          : <input className={input} type={f.secret ? "password" : "text"} autoComplete="off" spellCheck={false} value={values[f.key] ?? ""} placeholder={f.placeholder} onChange={(e) => setValues({ ...values, [f.key]: e.target.value })} />}
        {f.hint && <span className="mt-1 block text-[11px] text-zinc-500">{f.hint}</span>}
      </label>)}
      <label className="text-xs text-zinc-400">Also send past events
        <select className={input} value={backfill} onChange={(e) => setBackfill(Number(e.target.value))}><option value={0}>No, new events only</option><option value={1}>Last day</option><option value={7}>Last 7 days</option><option value={30}>Last 30 days</option></select>
      </label>
      <div className="flex items-end sm:col-span-2"><button type="submit" disabled={busy !== null} className="inline-flex min-h-9 items-center rounded-full bg-[#f3f3f3] px-4 text-sm text-black hover:bg-white disabled:opacity-50">{busy === "create" ? "Saving…" : "Save stream"}</button></div>
    </form>
    {note && <p role={note.tone === "error" ? "alert" : "status"} className={`mt-3 text-xs ${note.tone === "error" ? "text-rose-300" : "text-zinc-300"}`}>{note.text}</p>}
  </section>;
}
