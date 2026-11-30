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

/** Workspace owners choose how long a browser sign-in lasts before people must sign in again. */
export function SessionPolicyPanel() {
  const [state, setState] = useState<{ maxSessionHours: number | null; canEdit: boolean } | null>(null);
  const [note, setNote] = useState("");
  useEffect(() => { void (async () => {
    try { const res = await fetch("/api/control/settings/session-policy", { cache: "no-store" }); const body = await res.json(); if (res.ok && body.ok) setState(body.data); } catch { /* hidden when unavailable */ }
  })(); }, []);
  if (!state) return null;
  async function save(value: number | null) {
    setNote("");
    const res = await fetch("/api/control/settings/session-policy", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ maxSessionHours: value }) }).catch(() => null);
    const body = res ? await res.json().catch(() => null) : null;
    if (res?.ok && body?.ok) { setState((s) => s && { ...s, maxSessionHours: value }); setNote("Saved. People whose sign-in is older than this will be asked to sign in again."); }
    else setNote(body?.error === "workspace_owner_required" ? "Only a workspace owner can change this." : "The setting could not be saved. Try again.");
  }
  return (
    <section className="mt-6 rounded-xl border border-white/8 bg-[#171717] p-6" aria-labelledby="session-policy-heading">
      <h2 id="session-policy-heading" className="text-base font-medium">Session length for this workspace</h2>
      <p className="mt-2 max-w-2xl text-xs leading-6 text-zinc-400">How long a browser sign-in lasts before people in this workspace must sign in again. Use a shorter time to match your company&apos;s policy. Desktop app sessions are managed under Sessions.</p>
      <label className="mt-4 flex items-center gap-3 text-sm">
        <span className="text-zinc-300">Require signing in again after</span>
        <select value={state.maxSessionHours ?? ""} disabled={!state.canEdit} onChange={(e) => void save(e.target.value === "" ? null : Number(e.target.value))} className="rounded-md border border-white/10 bg-black/30 px-2 py-1 text-sm text-zinc-100">
          {OPTIONS.map((o) => <option key={String(o.value)} value={o.value ?? ""}>{o.label}</option>)}
        </select>
      </label>
      {!state.canEdit && <p className="mt-2 text-xs text-zinc-500">Only a workspace owner can change this.</p>}
      {note && <p aria-live="polite" className="mt-2 text-xs text-zinc-300">{note}</p>}
    </section>
  );
}
