"use client";
/**
 * Cancel a deploy that is still in progress, confirmed in place. The previous version keeps serving;
 * the server stops the deploy at its next step (a build already running finishes first).
 */
import { useState } from "react";
import { api } from "./hostingUi";

const ERRORS: Record<string, string> = {
  not_in_progress: "This deploy already finished, so there is nothing to cancel.",
  rollout_changed: "This deploy moved on while you were deciding. Look at it again.",
  rollout_not_found: "V19 could not find this deploy.",
  deploy_permission_required: "Your role can't cancel deploys in this workspace.",
};

export function CancelDeploy({ appId, rolloutId, step, onDone }: { appId: string; rolloutId: string; step: string; onDone: () => Promise<unknown> | void }) {
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const what = step === "building" ? "A build that is running finishes first; nothing it built starts." : step === "pending" ? "It hasn't started on the server yet." : "It stops before it takes any traffic.";
  async function cancel() {
    setBusy(true); setError(null);
    const res = await api<{ status: string; effect: string }>(`/api/control/hosting/apps/${appId}/cancel`, { method: "POST", json: { rolloutId } });
    setBusy(false);
    if (!res.ok) { setError(ERRORS[res.error] ?? "V19 could not cancel this deploy right now. Try again in a moment."); return; }
    setDone(res.data.effect); setAsking(false);
    await onDone();
  }
  if (done) return <p className="mt-2 text-xs text-zinc-300" role="status">Cancelled. {done}</p>;
  if (!asking) return <button type="button" className="hosting-btn hosting-btn-quiet mt-2 text-xs" onClick={() => { setAsking(true); setError(null); }}>Cancel deploy</button>;
  return (
    <div className="hosting-cancel-confirm mt-2" role="group" aria-label="Cancel this deploy">
      <p className="text-xs text-zinc-300">Cancel this deploy? {what} The version serving now keeps serving.</p>
      <div className="mt-2 flex flex-wrap gap-2">
        <button type="button" className="hosting-btn text-xs" disabled={busy} onClick={cancel}>{busy ? "Cancelling…" : "Yes, cancel it"}</button>
        <button type="button" className="hosting-btn hosting-btn-quiet text-xs" disabled={busy} onClick={() => setAsking(false)}>Keep going</button>
      </div>
      {error && <p className="mt-2 text-xs text-red-200" role="alert">{error}</p>}
    </div>
  );
}
