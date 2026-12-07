"use client";

/**
 * Auditor Room offer in the cockpit's Audit & security → Evidence for auditors, right under the regulator evidence pack: the
 * moment a customer has an audit coming, they can give the auditor their own read-only room. The
 * price is on the button and the free path (download the pack) sits right above it. Shown only when
 * paid add-ons are turned on, or when the workspace already has rooms to manage.
 */
import { useCallback, useEffect, useState } from "react";
import { AUDITOR_ROOM, AUDITOR_ROOM_BUTTON, usdWhole } from "@/lib/billing/paidAddOns";
import { AUDITOR_ROOM_STATE_LABEL, type AuditorRoomState } from "@/lib/compliance/auditorRoomShared";

type Room = { id: string; framework: string; from: string; to: string; auditorLabel: string; state: AuditorRoomState; expiresAt: string | null; viewCount: number; lastViewedAt: string | null; closingDigest: string | null; link: string | null; refundUntil?: string | null };
type PreviewRow = { ref: string; date: string; what: string; environment: string; approvedBy: string; outcome: string; exceptions: string[] };
type Preview = { ok: true; population: number; byKind: { deployment: number; governed_change: number; agent_action: number }; withExceptions: number; rows: PreviewRow[] } | { ok: false; error: string };
type Listing = { ok: true; live: boolean; rooms: Room[] } | { ok: false; error: string };
const ENDPOINT = "/api/control/auditor-rooms";
const input = "mt-1 block rounded-lg border border-white/10 bg-black/30 px-3 py-2 text-sm text-zinc-100 focus-visible:outline-2 focus-visible:outline-zinc-300";
const FRAMEWORKS = [["dora", "DORA (EU)"], ["sox", "SOX ITGC"], ["soc2", "SOC 2 CC8.1"], ["pci", "PCI DSS 6.5"], ["iso27001", "ISO 27001 A.8.32"], ["hipaa", "HIPAA Security Rule"], ["hitrust", "HITRUST CSF"], ["nist80053", "NIST SP 800-53 CM-3"]] as const;
const ERRORS: Record<string, string> = {
  framework_invalid: "Choose a framework.",
  period_invalid: "Choose a period that has started, with From before To.",
  period_too_long: "A room covers at most 15 months.",
  auditor_label_invalid: "Type the audit firm or person, 2 to 80 letters.",
  auditor_room_not_available: "Auditor rooms are not available yet.",
  workspace_owner_required: "Only an owner or admin can open a room.",
  stripe_checkout_unavailable: "Card checkout could not start. Nothing was charged; try again.",
  purchase_already_started: "A checkout for this room already started. Check the room list below.",
  evidence_unavailable: "The evidence could not be read just now. Try the preview again in a minute.",
  opened: "Your auditor has opened this room, so the never-opened refund no longer applies.",
  window_passed: "The refund window for this room has passed.",
  already_refunded: "This room was already refunded.",
  refund_in_progress: "A refund for this room is already on its way.",
  payment_unavailable: "The refund could not be sent just now. Nothing changed; try again.",
};
const plural = (n: number, one: string, many: string) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;
const day = (iso: string | null) => (iso ? iso.slice(0, 10) : "");

function newKey(): string {
  const bytes = new Uint8Array(18);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

export function AuditorRoomPanel({ live }: { live: boolean }) {
  const [listing, setListing] = useState<Listing | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [form, setForm] = useState({ framework: "sox", from: "", to: "", auditorLabel: "" });
  const [key] = useState(newKey);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [previewing, setPreviewing] = useState(false);
  const [confirmRefund, setConfirmRefund] = useState<string | null>(null);

  const load = useCallback(async () => {
    const res = await fetch(ENDPOINT, { cache: "no-store" }).catch(() => null);
    setListing((await res?.json().catch(() => null)) ?? { ok: false, error: "unavailable" });
  }, []);
  useEffect(() => { void load(); }, [load]);

  const rooms = listing?.ok ? listing.rooms : [];
  if (!live && rooms.length === 0) return null;

  async function open(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setNote(null);
    const res = await fetch(ENDPOINT, { method: "POST", headers: { "Content-Type": "application/json", "Idempotency-Key": key }, body: JSON.stringify(form), cache: "no-store" }).catch(() => null);
    const body = (await res?.json().catch(() => null)) as { ok?: boolean; url?: string; error?: string } | null;
    if (body?.ok && body.url) { window.location.assign(body.url); return; }
    setBusy(false);
    setNote(ERRORS[body?.error ?? ""] ?? "The room could not be opened. Nothing was charged.");
    void load();
  }

  async function look() {
    setPreviewing(true); setPreview(null); setNote(null);
    const q = new URLSearchParams({ framework: form.framework, from: form.from, to: form.to });
    const res = await fetch(`${ENDPOINT}/preview?${q}`, { cache: "no-store" }).catch(() => null);
    const body = (await res?.json().catch(() => null)) as Preview | null;
    setPreviewing(false);
    if (body?.ok) setPreview(body); else setNote(ERRORS[(body && !body.ok && body.error) || ""] ?? "The preview could not be shown. Nothing was charged.");
  }

  async function refund(id: string) {
    setBusy(true); setNote(null); setConfirmRefund(null);
    const res = await fetch(`${ENDPOINT}/${encodeURIComponent(id)}/refund`, { method: "POST", cache: "no-store" }).catch(() => null);
    const body = (await res?.json().catch(() => null)) as { ok?: boolean; amountCents?: number; error?: string } | null;
    setBusy(false);
    setNote(body?.ok ? `Refunded ${usdWhole(body.amountCents ?? AUDITOR_ROOM.priceCents)} to the card you paid with. Banks usually show it in 5 to 10 business days. The room is closed.` : ERRORS[body?.error ?? ""] ?? "The refund could not be sent just now. Nothing changed; try again.");
    void load();
  }

  async function close(id: string) {
    setBusy(true);
    await fetch(`${ENDPOINT}/${encodeURIComponent(id)}/close`, { method: "POST", cache: "no-store" }).catch(() => null);
    setBusy(false);
    void load();
  }

  return (
    <section id="auditor-room" aria-labelledby="insights-auditor-room" className="mt-8">
      <h2 id="insights-auditor-room" className="text-base font-medium">Auditor room</h2>
      <p className="mt-2 max-w-2xl text-sm text-zinc-400">Your auditor will test samples from this pack.</p>
      <details className="cockpit-how"><summary>How it works</summary><p>Give them their own room instead of screenshots: read-only, one framework and period, a reproducible random sample with the full evidence for each change, and every view written to your audit log. Open {AUDITOR_ROOM.openDays} days; close it any time.
        {live ? ` ${usdWhole(AUDITOR_ROOM.priceCents)} per audit period, paid once by card, no renewal. Downloading the pack above stays free.` : ""}</p></details>
      {live ? (
        <form onSubmit={open} className="mt-4 flex max-w-3xl flex-wrap items-end gap-3">
          <label className="text-xs text-zinc-400">Framework
            <select value={form.framework} onChange={(e) => setForm({ ...form, framework: e.target.value })} className={input}>{FRAMEWORKS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
          </label>
          <label className="text-xs text-zinc-400">From<input type="date" required value={form.from} onChange={(e) => setForm({ ...form, from: e.target.value })} className={input} /></label>
          <label className="text-xs text-zinc-400">To<input type="date" required value={form.to} onChange={(e) => setForm({ ...form, to: e.target.value })} className={input} /></label>
          <label className="text-xs text-zinc-400">Auditor<input type="text" required minLength={2} maxLength={80} placeholder="Audit firm" value={form.auditorLabel} onChange={(e) => setForm({ ...form, auditorLabel: e.target.value })} className={`${input} w-48`} /></label>
          <button type="button" disabled={previewing || !form.from || !form.to} onClick={() => void look()} className="inline-flex min-h-9 items-center rounded-full border border-white/15 px-4 text-sm text-zinc-200 hover:bg-white/5 disabled:opacity-40">{previewing ? "Looking…" : "Preview it free"}</button>
          <button type="submit" disabled={busy} className="inline-flex min-h-9 items-center rounded-full bg-[#f3f3f3] px-4 text-sm font-medium text-black hover:bg-white disabled:opacity-50">{AUDITOR_ROOM_BUTTON}</button>
        </form>
      ) : null}
      {live ? <p className="mt-2 max-w-3xl text-xs text-zinc-500">Paid once, no renewal. If your auditor never opens the room, you get the full {usdWhole(AUDITOR_ROOM.priceCents)} back.</p> : null}
      {preview?.ok ? (
        <div aria-label="Auditor room preview" className="mt-4 max-w-3xl rounded-xl border border-white/10 p-4 text-sm">
          {preview.population === 0 ? (
            <p className="text-zinc-300">There are no production changes in this period, so a room would have nothing to sample. Choose another period before paying.</p>
          ) : (<>
            <p className="text-zinc-100">Your auditor could sample {plural(preview.population, "production change", "production changes")} from this period.</p>
            <p className="mt-1 text-xs text-zinc-500">{plural(preview.byKind.deployment, "deployment", "deployments")} · {plural(preview.byKind.governed_change, "governed change", "governed changes")} · {plural(preview.byKind.agent_action, "agent action", "agent actions")}{preview.withExceptions ? ` · ${plural(preview.withExceptions, "change", "changes")} the pack already flags, worth explaining before the audit` : ""}</p>
            <table className="mt-3 w-full text-left text-xs">
              <caption className="sr-only">A few changes drawn the way the room draws its sample</caption>
              <thead className="text-zinc-500"><tr><th className="py-1 pe-3 font-normal">Date</th><th className="py-1 pe-3 font-normal">Change</th><th className="py-1 pe-3 font-normal">Approved by</th><th className="py-1 font-normal">Outcome</th></tr></thead>
              <tbody className="text-zinc-300">{preview.rows.map((row) => <tr key={row.ref} className="border-t border-white/5"><td className="py-1.5 pe-3 whitespace-nowrap">{day(row.date)}</td><td className="py-1.5 pe-3">{row.what}</td><td className="py-1.5 pe-3">{row.approvedBy || "Not recorded"}</td><td className="py-1.5">{row.outcome}</td></tr>)}</tbody>
            </table>
            <p className="mt-2 text-xs text-zinc-500">In the room the auditor draws up to {AUDITOR_ROOM.maxSampleSize} rows with their own seed and sees every column of evidence. This preview is free and is not recorded as an auditor visit.</p>
          </>)}
        </div>
      ) : null}
      {note ? <p role="status" className="mt-3 text-sm text-zinc-300">{note}</p> : null}
      {rooms.length ? (
        <ul className="mt-6 max-w-3xl divide-y divide-white/5 rounded-xl border border-white/10">
          {rooms.map((r) => (
            <li key={r.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-sm">
              <div>
                <p className="text-zinc-100">{r.auditorLabel} · {r.framework.toUpperCase()} · {r.from} to {r.to}</p>
                <p className="mt-0.5 text-xs text-zinc-500">{AUDITOR_ROOM_STATE_LABEL[r.state]}{r.state === "open" && r.expiresAt ? `, until ${day(r.expiresAt)}` : ""} · {r.viewCount} {r.viewCount === 1 ? "view" : "views"}{r.lastViewedAt ? `, last ${day(r.lastViewedAt)}` : ""}{r.closingDigest ? ` · closing record ${r.closingDigest.slice(0, 12)}` : ""}</p>
                {r.refundUntil ? <p className="mt-0.5 text-xs text-zinc-500">Your auditor hasn&apos;t opened it yet. If they never do, you can get the full {usdWhole(AUDITOR_ROOM.priceCents)} back until {day(r.refundUntil)}.</p> : null}
              </div>
              <div className="flex gap-2">
                {r.link ? <button type="button" onClick={() => { void navigator.clipboard?.writeText(r.link!); setNote("Room link copied. Send it to your auditor."); }} className="inline-flex min-h-8 items-center rounded-lg border border-white/12 px-3 text-xs text-zinc-200 hover:bg-white/5">Copy link</button> : null}
                {r.state === "open" ? <button type="button" disabled={busy} onClick={() => void close(r.id)} className="inline-flex min-h-8 items-center rounded-lg border border-white/12 px-3 text-xs text-zinc-200 hover:bg-white/5 disabled:opacity-40">Close room</button> : null}
                {r.refundUntil && confirmRefund !== r.id ? <button type="button" disabled={busy} onClick={() => setConfirmRefund(r.id)} className="inline-flex min-h-8 items-center rounded-lg border border-white/12 px-3 text-xs text-zinc-200 hover:bg-white/5 disabled:opacity-40">Get {usdWhole(AUDITOR_ROOM.priceCents)} back</button> : null}
                {r.refundUntil && confirmRefund === r.id ? <>
                  <button type="button" disabled={busy} onClick={() => void refund(r.id)} className="inline-flex min-h-8 items-center rounded-lg bg-[#f3f3f3] px-3 text-xs font-medium text-black hover:bg-white disabled:opacity-40">Refund and close the room</button>
                  <button type="button" disabled={busy} onClick={() => setConfirmRefund(null)} className="inline-flex min-h-8 items-center rounded-lg border border-white/12 px-3 text-xs text-zinc-200 hover:bg-white/5">Keep it</button>
                </> : null}
              </div>
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}
