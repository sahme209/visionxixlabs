"use client";

/**
 * "Share" on a protected address: a link that lets someone without a V19 account open it until it ends, like Vercel's
 * shareable links. Needs sign in with V19 on (Settings → Routing and protection). Rules in hostingShareLinks.ts.
 */
import { useState } from "react";
import { SHARE_HOURS, shareHoursLabel, type ShareHours } from "@/lib/hosting/hostingShareLinks";
import type { OpsAction } from "./OpsTabs";

export function ShareLink({ rolloutId, act, signInOn }: { rolloutId: string; act: OpsAction; signInOn: boolean }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [link, setLink] = useState<{ url: string; endsAt: string } | null>(null);
  const [copied, setCopied] = useState(false);
  const make = async (hours: ShareHours) => {
    setBusy(true); setCopied(false);
    const r = await act({ action: "share_link", rolloutId, hours }, `Share link made. It opens this address for ${shareHoursLabel(hours)}.`);
    setBusy(false);
    const url = r.data?.url, endsAt = r.data?.endsAt;
    if (r.ok && typeof url === "string" && typeof endsAt === "string") setLink({ url, endsAt });
  };
  if (!open) return <button type="button" className="hosting-btn hosting-btn-quiet mt-2 text-xs" onClick={() => setOpen(true)}>Share…</button>;
  return (
    <div className="mt-2 space-y-2 text-xs">
      {!signInOn ? (
        <p className="text-zinc-400">Share links need <strong>Sign in with V19</strong> on (Settings → Routing and protection), because that is how this address checks them.</p>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2" role="group" aria-label="How long the link works">
            <span className="text-zinc-300">Link works for</span>
            {SHARE_HOURS.map((h) => <button key={h} type="button" className="hosting-btn text-xs" disabled={busy} onClick={() => void make(h)}>{shareHoursLabel(h)}</button>)}
          </div>
          {link && (
            <div className="hosting-card space-y-1 p-2">
              <div className="flex items-center gap-2">
                <input readOnly aria-label="Share link" className="hosting-input hosting-input-inline hosting-mono min-w-0 flex-1 text-xs" value={link.url} onFocus={(e) => e.currentTarget.select()} />
                <button type="button" className="hosting-btn text-xs" onClick={() => { void navigator.clipboard?.writeText(link.url).then(() => setCopied(true)).catch(() => setCopied(false)); }}>{copied ? "Copied" : "Copy"}</button>
              </div>
              <p className="text-zinc-400">Anyone with this link can open this address until {new Date(link.endsAt).toLocaleString()}. One link can&apos;t be stopped on its own: <em>Sign everyone out</em> under Settings stops every link and sign-in.</p>
            </div>
          )}
        </>
      )}
      <button type="button" className="hosting-btn hosting-btn-quiet text-xs" onClick={() => { setOpen(false); setLink(null); }}>Close</button>
    </div>
  );
}
