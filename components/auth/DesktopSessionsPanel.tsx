"use client";

import { useEffect, useRef, useState } from "react";
import { ConfirmDialog } from "@/components/cockpit/ConfirmDialog";

type DesktopSession = {
  id: string;
  deviceLabel: string;
  platform: string;
  desktopVersion?: string;
  issuedAt: string;
  expiresAt: string;
  lastSeenAt: string;
  status: "active" | "revoked" | "expired";
};

type LoadState = "loading" | "ready" | "unavailable";

function readableDate(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "Unknown" : date.toLocaleString();
}

/** Browser companion view of paired desktop sessions. It deliberately never
 * renders the bearer token, device fingerprint, or any provider credential. */
export function DesktopSessionsPanel() {
  const sessionsHeading = useRef<HTMLHeadingElement>(null);
  const [sessions, setSessions] = useState<DesktopSession[]>([]);
  const [state, setState] = useState<LoadState>("loading");
  const [pendingSession, setPendingSession] = useState<DesktopSession | null>(null);
  const [revoking, setRevoking] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    void fetch("/api/desktop/session", { cache: "no-store", credentials: "include" })
      .then(async (response) => ({ response, body: await response.json().catch(() => null) }))
      .then(({ response, body }) => {
        if (!active) return;
        if (!response.ok || !Array.isArray(body?.data?.sessions)) {
          setState("unavailable");
          return;
        }
        setSessions(body.data.sessions);
        setState("ready");
      })
      .catch(() => { if (active) setState("unavailable"); });
    return () => { active = false; };
  }, [attempt]);

  async function revoke(sessionId: string) {
    setRevoking(sessionId);
    setError(null);
    try {
      const response = await fetch(`/api/desktop/session?id=${encodeURIComponent(sessionId)}`, {
        method: "DELETE",
        credentials: "include",
      });
      if (!response.ok) throw new Error("revoke_failed");
      setSessions((current) => current.filter((session) => session.id !== sessionId));
    } catch {
      setError("Device revocation was not confirmed. Refresh the session list before trying again; the request may have completed.");
    } finally {
      setRevoking(null);
      setPendingSession(null);
    }
  }

  return (
    <section className="rounded-2xl border border-white/8 bg-white/2.5 p-4 sm:p-7" aria-labelledby="paired-devices-title">
      <p className="text-[11px] uppercase tracking-[0.18em] text-zinc-400">Session security</p>
      <h2 ref={sessionsHeading} tabIndex={-1} id="paired-devices-title" className="mt-3 text-lg font-medium text-zinc-100">Paired V19 devices</h2>
      <p className="mt-2 max-w-2xl text-sm leading-6 text-zinc-500">Review active desktop pairings for this workspace. Revoking a device immediately prevents its paired session from reaching V19&apos;s protected APIs.</p>

      {state === "loading" && <p role="status" className="cockpit-loading mt-5">Loading paired devices…</p>}
      {state === "unavailable" && <div role="alert" className="cockpit-notice mt-5"><p>Paired-device status is temporarily unavailable. No device details are shown until the server can verify them.</p><button type="button" className="cockpit-btn cockpit-btn-sm" onClick={() => { setState("loading"); setAttempt((n) => n + 1); }}>Try again</button></div>}
      {state === "ready" && sessions.length === 0 && <p className="mt-5 rounded-xl border border-white/[0.07] bg-black/10 px-4 py-3 text-sm leading-6 text-zinc-500">No active V19 devices are paired to this workspace.</p>}
      {state === "ready" && sessions.length > 0 && <ul className="mt-5 overflow-hidden rounded-xl border border-white/[0.07]">
        {sessions.map((session) => (
          <li key={session.id} className="flex flex-col gap-4 border-b border-white/6 px-4 py-4 last:border-b-0 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <p className="text-sm font-medium text-zinc-200">{session.deviceLabel}</p>
              <p className="mt-1 text-xs leading-5 text-zinc-500">{session.platform}{session.desktopVersion ? ` · V19 ${session.desktopVersion}` : ""} · last seen {readableDate(session.lastSeenAt)}</p>
            </div>
            <button type="button" onClick={() => setPendingSession(session)} disabled={revoking === session.id} className="min-h-9 self-start rounded-lg border border-rose-300/20 px-3 text-xs font-medium text-rose-200 transition hover:bg-rose-300/8 disabled:opacity-60 sm:self-auto">
              {revoking === session.id ? "Revoking…" : "Revoke device"}
            </button>
          </li>
        ))}
      </ul>}
      {pendingSession && <ConfirmDialog title="Revoke device access?" onCancel={() => setPendingSession(null)} onConfirm={() => void revoke(pendingSession.id)} confirmLabel="Revoke device" returnFocusRef={sessionsHeading} busy={revoking !== null}>The paired session for {pendingSession.deviceLabel} will lose access to V19. Your browser session and other devices stay signed in.</ConfirmDialog>}
      {error && <p role="status" className="mt-4 text-sm leading-6 text-rose-300">{error}</p>}
    </section>
  );
}
