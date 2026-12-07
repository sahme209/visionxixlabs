"use client";

/**
 * Initiate add-on purchase — Phase 386 client component.
 *
 * POSTs to /api/billing/add-ons/purchase and redirects to the
 * url returned by the server. A non-secret per-SKU intent key survives reloads;
 * uncertain outcomes never silently create a new purchase.
 */

import { useLayoutEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { BoltIcon, ArrowPathIcon, ExclamationTriangleIcon } from "@heroicons/react/24/outline";

interface Props {
  sku: string;
  organizationId: string;
  label?: string;
  /** Click-through: the buyer must accept this Terms version before checkout (company commitments). */
  termsVersion?: string;
}

type State =
  | { kind: "idle" }
  | { kind: "initiating" }
  | { kind: "error"; message: string; finalized?: boolean; purchaseId?: string };

export function PurchaseAddOnButton(props: Props) {
  return <ScopedPurchaseButton key={JSON.stringify([props.organizationId, props.sku])} {...props} />;
}

function ScopedPurchaseButton({ sku, organizationId, label = "Buy", termsVersion }: Props) {
  const [accepted, setAccepted] = useState(false);
  const router = useRouter();
  const active = useRef(false);
  const [state, setState] = useState<State>({ kind: "idle" });
  useLayoutEffect(() => {
    active.current = true;
    return () => { active.current = false; };
  }, []);

  async function buy(retried = false) {
    if (state.kind === "initiating" && !retried) return;
    setState({ kind: "initiating" });
    try {
      const storageKey = `axiom:credit-checkout:${organizationId}:${sku}`;
      let intentKey = sessionStorage.getItem(storageKey);
      if (!intentKey) {
        intentKey = `credit_${crypto.randomUUID()}`;
        sessionStorage.setItem(storageKey, intentKey);
        if (sessionStorage.getItem(storageKey) !== intentKey) throw new Error("intent_storage_unavailable");
      }
      if (!/^[A-Za-z0-9_-]{16,100}$/.test(intentKey)) throw new Error("intent_storage_unavailable");
      const res = await fetch("/api/billing/add-ons/purchase", {
        method: "POST",
        headers: { "Content-Type": "application/json", "Idempotency-Key": intentKey },
        credentials: "include",
        body: JSON.stringify({ sku, organizationId, ...(termsVersion ? { acceptedTermsVersion: accepted ? termsVersion : null } : {}) }),
      });
      const json = await res.json() as { ok?: boolean; url?: string; error?: string; message?: string; purchaseStatus?: string; purchaseId?: string };
      if (!active.current) return;
      if (!res.ok || !json.ok || !json.url) {
        const finalized = json.error === "purchase_already_finalized" && ["paid", "failed", "expired", "refunded", "partially_refunded"].includes(json.purchaseStatus ?? "");
        // The saved key belongs to a checkout that was declined or expired: nothing was charged, so a
        // new click simply starts a new checkout. A paid one still needs the explicit button below.
        if (finalized && !retried && (json.purchaseStatus === "failed" || json.purchaseStatus === "expired")) { sessionStorage.removeItem(storageKey); return void buy(true); }
        setState({ kind: "error", finalized, purchaseId: json.purchaseId, message: finalized
          ? "You already bought this in this browser session. To buy it again, start a new purchase."
          : json.error === "workspace_owner_required"
            ? "Only workspace owners and admins can buy credits."
          : json.error === "terms_acceptance_required"
            ? "Accept the V19 Terms for your company to continue."
          : json.error === "billing_disabled" || json.error === "credit_sales_closed"
            ? "Credit purchases are not open yet."
          : json.error === "checkout_reconciliation_required"
            ? "This purchase needs reconciliation. Contact support before starting another purchase."
            : json.message ?? "Checkout could not be confirmed. Keep this purchase reference and contact support before starting another purchase." });
        return;
      }
      router.push(json.url);
    } catch {
      if (!active.current) return;
      setState({ kind: "error", message: "Checkout could not be confirmed. Keep this purchase reference and contact support before starting another purchase." });
    }
  }

  return (
    <div className="flex items-center gap-2 flex-wrap">
      {termsVersion && (
        <label className="flex items-start gap-2 text-xs text-zinc-300">
          <input type="checkbox" checked={accepted} onChange={(e) => setAccepted(e.target.checked)} className="mt-0.5" />
          <span>I accept the <a href="/terms" target="_blank" rel="noreferrer" className="underline underline-offset-2">V19 Terms</a> for my company</span>
        </label>
      )}
      <button
        onClick={() => void buy()}
        disabled={state.kind === "initiating" || (!!termsVersion && !accepted)}
        className="inline-flex min-h-8 items-center gap-1.5 rounded-md border border-white/10 bg-white/4 px-3 text-[13px] font-medium text-zinc-100 hover:border-white/20 hover:bg-white/8 disabled:cursor-not-allowed disabled:opacity-50"
      >
        {state.kind === "initiating" ? (
          <>
            <ArrowPathIcon className="h-3 w-3 animate-spin" />
            Starting…
          </>
        ) : (
          <>
            <BoltIcon className="h-3 w-3" />
            {label}
          </>
        )}
      </button>
      {state.kind === "error" && state.finalized && (
        <button onClick={() => {
          try {
            sessionStorage.removeItem(`axiom:credit-checkout:${organizationId}:${sku}`);
            setState({ kind: "idle" });
          } catch {
            setState({ kind: "error", message: "Purchase reference storage is unavailable. Contact support." });
          }
        }} className="text-xs underline">Start a new purchase</button>
      )}
      {state.kind === "error" && (
        <span role="alert" className="text-xs text-rose-300 inline-flex items-center gap-1">
          <ExclamationTriangleIcon className="h-3 w-3" />
          {state.message}
          {state.purchaseId && <span className="break-all">Purchase reference {state.purchaseId}</span>}
        </span>
      )}
    </div>
  );
}
