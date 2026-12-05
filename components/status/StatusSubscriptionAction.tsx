"use client";
import { useState } from "react";

/** One button that confirms or ends a status email subscription. Opening the page changes nothing. */
export function StatusSubscriptionAction({ action, token }: { action: "confirm" | "unsubscribe"; token: string }) {
  const [state, setState] = useState<"idle" | "busy" | "done" | "error">("idle");
  async function go() {
    setState("busy");
    const r = await fetch("/api/status/subscription", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action, token }) }).then((x) => x.json()).catch(() => null);
    setState(r?.ok ? "done" : "error");
  }
  if (state === "done") return <p role="status" className="mt-6 text-sm text-zinc-200">{action === "confirm" ? "Done. You'll get an email when V19 has an incident, and when it's resolved." : "Done. You won't get any more V19 status emails."}</p>;
  return (
    <div className="mt-6 space-y-2">
      <button type="button" onClick={() => void go()} disabled={state === "busy"} className="rounded-lg bg-zinc-100 px-4 py-2 text-sm font-medium text-zinc-950 disabled:opacity-50">{action === "confirm" ? "Confirm status emails" : "Unsubscribe"}</button>
      {state === "error" && <p role="alert" className="text-sm text-rose-300">That didn&apos;t work. The link may have expired; subscribe again from the status page.</p>}
    </div>
  );
}
