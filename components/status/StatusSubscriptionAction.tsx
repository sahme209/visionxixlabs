"use client";
import { useState } from "react";
import { subscriptionError, subscriptionErrorText, type SubscriptionError } from "@/lib/status/subscriptionMessages";

/** One button that confirms or ends a status email subscription. Opening the page changes nothing. */
export function StatusSubscriptionAction({ action, token }: { action: "confirm" | "unsubscribe"; token: string }) {
  const [state, setState] = useState<"idle" | "busy" | "done" | "error">("idle");
  const [error, setError] = useState<SubscriptionError>("unavailable");
  async function go() {
    setState("busy");
    const r = await fetch("/api/status/subscription", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action, token }) }).then((x) => x.json()).catch(() => null);
    if (r?.ok) setState("done");
    else { setError(subscriptionError(r)); setState("error"); }
  }
  if (state === "done") return <p role="status" className="mt-6 text-sm text-zinc-200">{action === "confirm" ? "Done. You'll get an email when V19 has an incident, and when it's resolved." : "Done. You won't get any more V19 status emails."} <a href="/status" className="underline underline-offset-4 hover:text-white">Back to the status page</a></p>;
  return (
    <div className="mt-6 space-y-2">
      <button type="button" onClick={() => void go()} disabled={state === "busy"} className="rounded-full bg-white px-5 py-2.5 text-sm font-medium text-zinc-950 shadow-[0_1px_0_rgba(255,255,255,0.4)_inset] transition hover:bg-zinc-200 disabled:opacity-50">{action === "confirm" ? "Confirm status emails" : "Unsubscribe"}</button>
      {state === "error" && <p role="alert" className="text-sm text-zinc-200">{subscriptionErrorText(action, error)}</p>}
    </div>
  );
}
