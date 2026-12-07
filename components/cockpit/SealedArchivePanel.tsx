"use client";

/**
 * Sealed 7-year archive in the cockpit's Audit & security → Streams & retention, right under the
 * retention policy. Offered in full only when it answers a real need (retention is waiting for a copy
 * outside V19 and no stream gives one, or the policy keeps six years or more); otherwise one quiet line;
 * nothing at all once it is running. The free path, audit streams to your own bucket, sits next to it.
 */
import { useCallback, useEffect, useState } from "react";
import { SEALED_ARCHIVE_BUTTON } from "@/lib/billing/paidAddOns";

type ArchivedWindow = { sequence: number; sealHash: string; eventCount: number; recordCount: number; sizeBytes: number; archivedAt: string; retainUntil: string; bundleSha256: string };
type Listing =
  | { ok: true; live: boolean; offer: "none" | "quiet" | "full"; gap?: string | null; renewEarly?: boolean; activeUntil?: string | null; state: "not_started" | "active" | "lapsed"; statusText: string; canDownload: boolean; total: number; windows: ArchivedWindow[] }
  | { ok: false; error: string };
const ENDPOINT = "/api/control/audit/sealed-archive";
const ERRORS: Record<string, string> = {
  sealed_archive_not_available: "The sealed archive is not available yet.",
  sealed_archive_notice_period: "The sealed archive opens to new customers once the subprocessor notice period ends.",
  workspace_owner_required: "Only an owner or admin can start the archive.",
  stripe_checkout_unavailable: "Card checkout could not start. Nothing was charged; try again.",
  purchase_already_started: "A checkout already started. Refresh in a minute.",
};
const day = (iso: string) => iso.slice(0, 10);
const size = (b: number) => (b >= 1_048_576 ? `${(b / 1_048_576).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`);
const button = "inline-flex min-h-9 items-center rounded-full bg-[#f3f3f3] px-4 text-sm font-medium text-black hover:bg-white disabled:opacity-50";
const quiet = "inline-flex min-h-8 items-center rounded-lg border border-white/12 px-3 text-xs text-zinc-200 hover:bg-white/5 disabled:opacity-40";

function newKey(): string {
  const bytes = new Uint8Array(18);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

export function SealedArchivePanel() {
  const [listing, setListing] = useState<Listing | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [key] = useState(newKey);

  const load = useCallback(async () => {
    const res = await fetch(ENDPOINT, { cache: "no-store" }).catch(() => null);
    setListing((await res?.json().catch(() => null)) ?? { ok: false, error: "unavailable" });
  }, []);
  useEffect(() => { void load(); }, [load]);

  if (!listing?.ok) return null;
  const { offer, state, windows } = listing;
  // Nothing to show: not offered here and never bought.
  if (offer === "none" && state === "not_started" && listing.total === 0) return null;

  async function start() {
    setBusy(true); setNote(null);
    const res = await fetch(ENDPOINT, { method: "POST", headers: { "Idempotency-Key": key }, cache: "no-store" }).catch(() => null);
    const body = (await res?.json().catch(() => null)) as { ok?: boolean; url?: string; error?: string } | null;
    if (body?.ok && body.url) { window.location.assign(body.url); return; }
    setBusy(false);
    setNote(ERRORS[body?.error ?? ""] ?? "The archive could not start. Nothing was charged.");
  }

  async function download(sequence: number) {
    setBusy(true); setNote(null);
    const res = await fetch(`${ENDPOINT}?download=${sequence}`, { cache: "no-store" }).catch(() => null);
    const body = (await res?.json().catch(() => null)) as { ok?: boolean; url?: string; bundleSha256?: string } | null;
    setBusy(false);
    if (body?.ok && body.url) { window.location.assign(body.url); setNote(`Bundle SHA-256 ${body.bundleSha256}. Check it offline with the steps in the docs.`); return; }
    setNote("The window could not be downloaded right now. Try again in a minute.");
  }

  if (offer === "quiet" && state === "not_started") {
    return (
      <p id="sealed-archive" className="mt-4 max-w-2xl text-xs leading-5 text-zinc-500">
        Need history kept for seven years? V19 can keep a write-once copy of every sealed window, locked so nobody can change or delete it.{" "}
        <button type="button" disabled={busy} onClick={() => void start()} className="text-zinc-300 underline underline-offset-2 hover:text-white disabled:opacity-50">$290 for 12 months</button>, no renewal. Streaming to your own bucket stays free.
        {note ? <span role="status" className="block text-zinc-300">{note}</span> : null}
      </p>
    );
  }

  return (
    <section id="sealed-archive" aria-labelledby="sealed-archive-heading" className="mt-6 rounded-xl border border-white/8 bg-[#111111] p-4">
      <h2 id="sealed-archive-heading" className="text-sm font-medium">Sealed 7-year archive</h2>
      {state === "not_started" ? (
        <>
          {listing.gap ? <p className="mt-1 max-w-2xl text-xs leading-5 text-zinc-200" data-testid="sealed-archive-gap">{listing.gap}</p> : null}
          <p className={`${listing.gap ? "mt-2" : "mt-1"} max-w-2xl text-xs leading-5 text-zinc-400`}>
            Retention removes old history only once a copy exists outside V19. If you don&apos;t run your own bucket, V19 can keep that copy: every sealed window, with its events and records, written once and locked for seven years after it ends. Nobody can shorten the lock or delete it, V19 included. Each window downloads as one bundle your auditor can check offline against its seal.
          </p>
          <p className="mt-2 max-w-2xl text-xs leading-5 text-zinc-400">$290 for 12 months, paid once by card. Nothing renews on its own; we email 14 days before the year ends. Windows already archived stay locked for their seven years whether you renew or not.</p>
          <div className="mt-3 flex flex-wrap items-center gap-3">
            <button type="button" disabled={busy} onClick={() => void start()} className={button}>{SEALED_ARCHIVE_BUTTON}</button>
            <a href="#audit-streams" className="text-xs text-zinc-400 underline underline-offset-2 hover:text-zinc-200">Or stream to your own bucket for free</a>
          </div>
        </>
      ) : (
        <p className="mt-1 max-w-2xl text-xs leading-5 text-zinc-400">{listing.statusText}</p>
      )}
      {state === "active" && listing.renewEarly ? (
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <button type="button" disabled={busy} onClick={() => void start()} className={button}>Renew early, $290 for 12 months</button>
          <span className="text-xs text-zinc-500">The new year starts{listing.activeUntil ? ` on ${day(listing.activeUntil)}` : " when this one ends"}, so no days are lost.</span>
        </div>
      ) : null}
      {state === "lapsed" && offer !== "none" ? <button type="button" disabled={busy} onClick={() => void start()} className={`${quiet} mt-3`}>Renew for 12 months, $290</button> : null}
      {note ? <p role="status" className="mt-3 text-xs text-zinc-300">{note}</p> : null}
      {windows.length ? (
        <>
          <p className="mt-4 text-xs text-zinc-500">{listing.total} {listing.total === 1 ? "window" : "windows"} archived{listing.total > windows.length ? `, newest ${windows.length} shown` : ""}.</p>
          <ul className="mt-2 max-w-3xl divide-y divide-white/5 rounded-xl border border-white/10">
            {windows.map((w) => (
              <li key={w.sequence} className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 text-xs">
                <div>
                  <p className="text-zinc-100">Seal #{w.sequence} · {w.eventCount} events{w.recordCount ? `, ${w.recordCount} records` : ""} · {size(w.sizeBytes)}</p>
                  <p className="mt-0.5 text-zinc-500">Archived {day(w.archivedAt)} · locked until {day(w.retainUntil)} · seal {w.sealHash.slice(0, 12)}</p>
                </div>
                {listing.canDownload ? <button type="button" disabled={busy} onClick={() => void download(w.sequence)} className={quiet}>Download</button> : null}
              </li>
            ))}
          </ul>
        </>
      ) : state === "active" ? <p className="mt-3 text-xs text-zinc-500">The first windows are archived within the hour.</p> : null}
    </section>
  );
}
