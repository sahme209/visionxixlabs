"use client";

import { useState } from "react";

const dateLabel = (iso: string) => new Date(iso).toLocaleDateString("en-US", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });

/** One-click company evaluation. Shows the expiry once started, or why it can't start. */
export function StartEvaluationButton({ startedUntil, canManage }: { startedUntil: string | null; canManage: boolean }) {
  const [until, setUntil] = useState<string | null>(startedUntil);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  if (until) return <p role="status" className="text-xs leading-5 text-zinc-300">Evaluation started. Its AI credit can be used until {dateLabel(until)}.</p>;
  if (!canManage) return <p className="text-xs leading-5 text-zinc-400">A workspace owner or admin can start the evaluation.</p>;
  const start = async () => {
    setBusy(true); setMessage(null);
    try {
      const res = await fetch("/api/billing/evaluation", { method: "POST", headers: { "content-type": "application/json" } });
      const body = await res.json().catch(() => null) as { ok?: boolean; data?: { expiresAt?: string }; message?: string; expiresAt?: string | null } | null;
      if (body?.ok && body.data?.expiresAt) setUntil(body.data.expiresAt);
      else if (body?.expiresAt) setUntil(body.expiresAt);
      else setMessage(body?.message ?? "The evaluation couldn't be started. Refresh and try again.");
    } catch {
      setMessage("The evaluation couldn't be started. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="flex flex-col gap-2">
      <button type="button" onClick={start} disabled={busy} className="flex min-h-10 items-center justify-center rounded-lg border border-white/15 px-4 text-sm text-zinc-200 hover:bg-white/5 disabled:opacity-50">{busy ? "Starting…" : "Start the evaluation"}</button>
      {message && <p role="alert" className="text-xs leading-5 text-zinc-300">{message}</p>}
    </div>
  );
}
