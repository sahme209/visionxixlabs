"use client";

import { useEffect, useState } from "react";

const OPTIONS: Array<{ value: number | null; label: string }> = [
  { value: null, label: "30 days (default)" },
  { value: 168, label: "7 days" },
  { value: 72, label: "3 days" },
  { value: 24, label: "24 hours" },
  { value: 12, label: "12 hours" },
  { value: 8, label: "8 hours" },
];

const IDLE_OPTIONS: Array<{ value: number | null; label: string }> = [
  { value: null, label: "Never (default)" },
  { value: 120, label: "2 hours" },
  { value: 60, label: "1 hour" },
  { value: 30, label: "30 minutes" },
  { value: 15, label: "15 minutes" },
];

/** Workspace owners choose how long a browser sign-in lasts, and how long it may sit idle, before people must sign in again. */
export function SessionPolicyPanel() {
  const [state, setState] = useState<{ maxSessionHours: number | null; idleMinutes?: number | null; requireMfa?: boolean; canEdit: boolean } | null>(null);
  const [note, setNote] = useState("");
  // Requiring two-step would stop someone (or V19 couldn't tell): the server's message and a confirm step.
  const [confirmMfa, setConfirmMfa] = useState<string | null>(null);
  useEffect(() => { void (async () => {
    try { const res = await fetch("/api/control/settings/session-policy", { cache: "no-store" }); const body = await res.json(); if (res.ok && body.ok) setState(body.data); } catch { /* hidden when unavailable */ }
  })(); }, []);
  if (!state) return null;
  async function save(change: { maxSessionHours?: number | null; idleMinutes?: number | null; requireMfa?: boolean }, confirm = false) {
    setNote("");
    setConfirmMfa(null);
    const res = await fetch("/api/control/settings/session-policy", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(confirm ? { ...change, confirm: true } : change) }).catch(() => null);
    const body = res ? await res.json().catch(() => null) : null;
    if (res?.ok && body?.ok) { setState((s) => s && { ...s, ...change }); setNote("Saved. Anyone past the new limit, including you, will be asked to sign in again."); }
    else if (body?.error === "would_stop_password_sign_ins") setConfirmMfa(typeof body.message === "string" ? body.message : "Requiring two-step sign-in would stop people who sign in with only a password.");
    else setNote(body?.error === "workspace_owner_required" ? "Only a workspace owner can change this." : body?.error === "owner_mfa_required_first" ? "Turn on two-step sign-in for your own account and sign in again with it first, so this doesn't lock you out." : "The setting could not be saved. Try again.");
  }
  return (
    <section className="mt-6 rounded-xl border border-white/8 bg-[#171717] p-6" aria-labelledby="session-policy-heading">
      <h2 id="session-policy-heading" className="text-base font-medium">Session length for this workspace</h2>
      <p className="mt-2 max-w-2xl text-xs leading-6 text-zinc-400">How long a browser sign-in lasts, and how long it may sit unused, before people in this workspace must sign in again. Clicking, typing and scrolling count as activity. Use shorter times to match your company&apos;s policy. Desktop app sessions are managed under Sessions.</p>
      <label className="mt-4 flex items-center gap-3 text-sm">
        <span className="text-zinc-300">Require signing in again after</span>
        <select value={state.maxSessionHours ?? ""} disabled={!state.canEdit} onChange={(e) => void save({ maxSessionHours: e.target.value === "" ? null : Number(e.target.value) })} className="rounded-md border border-white/10 bg-black/30 px-2 py-1 text-sm text-zinc-100">
          {OPTIONS.map((o) => <option key={String(o.value)} value={o.value ?? ""}>{o.label}</option>)}
        </select>
      </label>
      <label className="mt-3 flex items-center gap-3 text-sm">
        <span className="text-zinc-300">Sign out after no activity for</span>
        <select value={state.idleMinutes ?? ""} disabled={!state.canEdit} onChange={(e) => void save({ idleMinutes: e.target.value === "" ? null : Number(e.target.value) })} className="rounded-md border border-white/10 bg-black/30 px-2 py-1 text-sm text-zinc-100">
          {IDLE_OPTIONS.map((o) => <option key={String(o.value)} value={o.value ?? ""}>{o.label}</option>)}
        </select>
      </label>
      <label className="mt-3 flex items-center gap-3 text-sm">
        <input type="checkbox" checked={state.requireMfa === true} disabled={!state.canEdit} onChange={(e) => void save({ requireMfa: e.target.checked })} />
        <span className="text-zinc-300">Require two-step sign-in for password sign-ins</span>
      </label>
      {confirmMfa && (
        <div role="alert" className="mt-3 max-w-2xl rounded-lg border border-white/10 bg-black/20 p-3 text-xs leading-6 text-zinc-300">
          <p>{confirmMfa}</p>
          <div className="mt-2 flex gap-2">
            <button type="button" className="rounded-md bg-zinc-100 px-3 py-1 text-xs font-medium text-zinc-900" onClick={() => void save({ requireMfa: true }, true)}>Require two-step anyway</button>
            <button type="button" className="rounded-md border border-white/10 px-3 py-1 text-xs text-zinc-300" onClick={() => setConfirmMfa(null)}>Not yet</button>
          </div>
        </div>
      )}
      {!state.canEdit && <p className="mt-2 text-xs text-zinc-500">Only a workspace owner can change this.</p>}
      {note && <p aria-live="polite" className="mt-2 text-xs text-zinc-300">{note}</p>}
    </section>
  );
}
