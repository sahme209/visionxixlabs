"use client";

import { useEffect, useState } from "react";

const NATIVE_RETURN = "axiom-agent://billing/complete";

export default function DesktopBillingReturnPage() {
  // "?credit=success|cancelled" marks a return from a credit Checkout started in the desktop app.
  const [credit, setCredit] = useState<string | null>(null);
  useEffect(() => { setCredit(new URLSearchParams(window.location.search).get("credit")); }, []);
  useEffect(() => {
    const timer = window.setTimeout(() => window.location.assign(NATIVE_RETURN), 250);
    return () => window.clearTimeout(timer);
  }, []);

  return (
    <main className="flex min-h-screen items-center justify-center bg-[#09090b] px-4 text-white">
      <div className="w-full max-w-md rounded-2xl border border-white/10 bg-[#101014] p-8 text-center shadow-2xl">
        <p className="text-[10px] font-mono uppercase tracking-[0.22em] text-zinc-400">V19 billing</p>
        <h1 className="mt-4 text-3xl font-semibold tracking-tight">Return to the application</h1>
        <p className="mt-3 text-sm leading-6 text-zinc-400">{credit === "success" ? "Thank you. Your credit is added as soon as Stripe confirms the payment, usually within a minute; V19 shows it in Settings → Usage & billing." : credit === "cancelled" ? "Checkout was cancelled and nothing was charged." : "Your billing portal session is complete. V19 will refresh entitlement from the service; this browser return does not grant access by itself."}</p>
        <a href={NATIVE_RETURN} className="mt-7 inline-flex w-full items-center justify-center rounded-full bg-white px-5 py-3 text-sm font-semibold text-black hover:bg-zinc-100">
          Open V19
        </a>
      </div>
    </main>
  );
}
