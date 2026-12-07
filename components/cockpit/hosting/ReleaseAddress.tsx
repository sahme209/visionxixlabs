"use client";
/**
 * A release on its own address: one strip above the selected deployment's output. Opening it runs a copy of that
 * exact release on the app's preview server at an address that never changes for that release; the strip shows,
 * live, whether the copy is starting, serving or stopped, and how long it keeps running.
 */
import { useEffect, useState } from "react";
import { api, errorText, shortSha } from "./hostingUi";
import { releaseAddressCountdown } from "@/lib/hosting/hostingReleaseAddress";

export interface ReleaseAddressView { state: "starting" | "live" | "failed" | "stopped"; url: string | null; openedAt: string; endsAt: string; reason: string | null }

export function ReleaseAddress({ appId, release, hasPreviewServer, onChanged }: {
  appId: string;
  release: { id: string; commitSha: string; status: string; address?: ReleaseAddressView | null };
  hasPreviewServer: boolean;
  onChanged: () => Promise<unknown>;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 30_000); return () => clearInterval(t); }, []);

  // Only a release that went live has an address of its own.
  if (release.status !== "healthy") return null;
  const a = release.address ?? null;
  const sha = shortSha(release.commitSha);

  async function open() {
    setBusy(true); setError(null);
    const res = await api<{ url?: string; endsAt?: string }>(`/api/control/hosting/apps/${appId}/ops`, { method: "POST", json: { action: "open_release", releaseId: release.id } });
    setBusy(false);
    if (!res.ok) { setError(errorText(res.error, `It didn't open (${res.error}).`)); return; }
    await onChanged();
  }

  const running = a && (a.state === "starting" || a.state === "live");
  const openLabel = a?.state === "stopped" ? "Open it again" : a?.state === "failed" ? "Try again" : `Open ${sha} on its own address`;
  return (
    <section className={`hosting-address hosting-address--${a?.state ?? "none"}`} aria-label={`${sha} on its own address`} aria-live="polite">
      <div className="hosting-address-main">
        <span className="hosting-address-dot" aria-hidden="true" />
        <div className="min-w-0">
          {a?.url ? (
            a.state === "live"
              ? <a className="hosting-address-url hosting-mono" href={a.url} target="_blank" rel="noreferrer">{a.url.replace(/^https:\/\//, "")} ↗</a>
              : <span className="hosting-address-url hosting-mono">{a.url.replace(/^https:\/\//, "")}</span>
          ) : <span className="hosting-address-url">This release, on its own address</span>}
          <p className="hosting-address-note">
            {!a && "A copy of exactly this release runs on the preview server, at an address that stays the same for it. Plain settings of the first environment, never secrets. Runs for 24 hours."}
            {a?.state === "starting" && "Starting the copy. The address works once it passes its health check."}
            {a?.state === "live" && `Serving ${sha} · ${releaseAddressCountdown(new Date(a.openedAt), new Date(now))} · behind the preview password if one is set`}
            {a?.state === "failed" && (a.reason ? `The copy didn't start: ${a.reason}` : "The copy didn't start.")}
            {a?.state === "stopped" && "Stopped. Open it again to bring it back at the same address."}
          </p>
          {error && <p className="hosting-address-error" role="alert">{error}</p>}
        </div>
      </div>
      <div className="hosting-address-actions">
        {a?.state === "live" && a.url && <button type="button" className="hosting-btn text-xs" onClick={() => { void navigator.clipboard?.writeText(a.url!); setCopied(true); setTimeout(() => setCopied(false), 1500); }}>{copied ? "Copied" : "Copy address"}</button>}
        {!running && (hasPreviewServer
          ? <button type="button" className="hosting-btn hosting-btn-primary text-xs" disabled={busy} onClick={() => void open()}>{busy ? "Opening…" : openLabel}</button>
          : <span className="hosting-address-note">Choose a preview server in Settings to open releases on their own address.</span>)}
      </div>
    </section>
  );
}
