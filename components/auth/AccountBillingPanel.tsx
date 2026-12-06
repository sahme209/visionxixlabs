"use client";

import { useState } from "react";
import Link from "next/link";

export function AccountBillingPanel({
  planLabel,
  status,
  billingEnabled,
  canManage,
  hasStripeCustomer,
  compact = false,
}: {
  planLabel: string;
  status: string;
  billingEnabled: boolean;
  canManage: boolean;
  hasStripeCustomer: boolean;
  /** The small card on Usage & billing → Overview; the default is the full panel. */
  compact?: boolean;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function openPortal() {
    setBusy(true);
    setError(null);
    try {
      const response = await fetch("/api/billing/portal-session", { method: "POST" });
      const payload = await response.json() as {
        data?: { ok?: boolean; url?: string; reason?: string };
        error?: { userMessage?: string };
      };
      if (payload.data?.ok && payload.data.url) {
        window.location.assign(payload.data.url);
        return;
      }
      setError(payload.data?.reason || payload.error?.userMessage || "Billing management could not be opened.");
    } catch {
      setError("Billing management could not be reached. Try again shortly.");
    } finally {
      setBusy(false);
    }
  }

  const summary = billingEnabled && hasStripeCustomer ? "Manage invoices and payment methods in the secure billing portal." : billingEnabled ? "There is nothing to manage yet. Payment details appear here after your first purchase." : "Free to explore with approvals, audit history and recovery included. Prepaid AI credits are not on sale yet, so no charge can be started here.";
  if (compact) {
    return (
      <aside className="ub-card">
        <div className="ub-meter-head">
          <p className="text-[13px] text-zinc-400">Workspace plan</p>
          {status !== "no_plan" && <span className="rounded-full border border-white/8 px-2 py-0.5 text-[11px] uppercase tracking-[0.08em] text-zinc-400">{status.replaceAll("_", " ")}</span>}
        </div>
        <h2 className="ub-meter-value">{planLabel}</h2>
        <p className="ub-note mt-3">{summary}</p>
        <div className="mt-4">
          {billingEnabled && canManage && hasStripeCustomer ? (
            <button type="button" disabled={busy} onClick={() => void openPortal()} className="cockpit-btn">{busy ? "Opening secure portal…" : "Manage billing"}</button>
          ) : canManage ? (
            <Link href="/control/plans" className="cockpit-btn">Review plans</Link>
          ) : (
            <p className="ub-note">A workspace owner or admin manages billing.</p>
          )}
          {error ? <p role="alert" className="mt-3 text-xs leading-5 text-red-300">{error}</p> : null}
        </div>
      </aside>
    );
  }

  return (
    <aside className="rounded-2xl border border-white/8 bg-white/2.5 p-4">
      <p className="text-[11px] uppercase tracking-[0.18em] text-zinc-400">Workspace plan</p>
      <div className="mt-3 flex items-center justify-between gap-3">
        <h2 className="text-xl font-medium tracking-[-0.03em] text-zinc-100">{planLabel}</h2>
        {status !== "no_plan" && <span className="rounded-full border border-white/8 bg-white/3 px-2.5 py-1 text-[11px] uppercase tracking-[0.12em] text-zinc-400">{status.replaceAll("_", " ")}</span>}
      </div>
      <p className="mt-3 text-sm leading-6 text-zinc-500">
        {billingEnabled && hasStripeCustomer ? "Manage invoices and payment methods in the secure billing portal." : billingEnabled ? "There is nothing to manage yet. Payment details appear here after your first purchase." : "Free to explore with approvals, audit history and recovery included. Prepaid AI credits are not on sale yet, so no charge can be started here."}
      </p>
      <div className="mt-5">
        {billingEnabled && canManage && hasStripeCustomer ? (
          <button type="button" disabled={busy} onClick={() => void openPortal()} className="inline-flex min-h-10 items-center justify-center rounded-full bg-zinc-100 px-4 text-xs font-semibold text-zinc-950 transition hover:bg-white disabled:cursor-wait disabled:opacity-60">
            {busy ? "Opening secure portal…" : "Manage billing"}
          </button>
        ) : canManage ? (
          <Link href="/control/plans" className="inline-flex min-h-10 items-center justify-center rounded-full border border-white/10 px-4 text-xs font-medium text-zinc-200 transition hover:bg-white/5">Review plans</Link>
        ) : (
          <p className="text-xs leading-5 text-zinc-500">A workspace owner or admin manages billing.</p>
        )}
        {error ? <p role="alert" className="mt-3 text-xs leading-5 text-red-300">{error}</p> : null}
      </div>
    </aside>
  );
}
