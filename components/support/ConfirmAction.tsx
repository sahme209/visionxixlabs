"use client";
import { useState } from "react";

const ERRORS: Record<string, string> = {
  invalid_or_expired: "This link has expired. Ask V19 Support again and you'll get a fresh one.",
  not_allowed: "Only an owner or admin of the workspace can confirm this.",
  policy_changed: "Something changed since this was offered (for example, credit was used), so it no longer qualifies automatically. Reply to V19 Support and it will pass it to our team.",
  refunds_paused: "Automatic refunds are paused right now. Reply to V19 Support and it will pass your request to our team.",
  payment_unavailable: "The payment service didn't respond. Nothing was charged or refunded; try again in a few minutes.",
};

/** One explicit button press runs the action; loading the page never does. */
export function ConfirmAction({ endpoint, body, label, doneText }: { endpoint: string; body: Record<string, string>; label: string; doneText: string }) {
  const [state, setState] = useState<"idle" | "busy" | "done" | "error">("idle");
  const [message, setMessage] = useState<string | null>(null);
  async function go() {
    setState("busy"); setMessage(null);
    try {
      const res = await fetch(endpoint, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const data = await res.json().catch(() => null);
      if (data?.ok) { setState("done"); return; }
      setState("error"); setMessage(ERRORS[String(data?.error)] ?? "That didn't work. Nothing changed; try again.");
    } catch { setState("error"); setMessage("Network error. Nothing changed; try again."); }
  }
  if (state === "done") return <p role="status" className="mt-6 rounded-lg border border-emerald-400/20 bg-emerald-400/5 px-3 py-2 text-sm text-emerald-200">{doneText}</p>;
  return (
    <div className="mt-6">
      <button type="button" onClick={go} disabled={state === "busy"} className="rounded-lg bg-white px-4 py-2 text-sm font-medium text-black hover:bg-zinc-200 disabled:opacity-60">{state === "busy" ? "Working…" : label}</button>
      {message && <p role="alert" className="mt-3 text-sm text-rose-300">{message}</p>}
    </div>
  );
}
