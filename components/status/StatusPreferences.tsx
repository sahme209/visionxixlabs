"use client";
import { useState } from "react";
import { subscriptionError, subscriptionErrorText, type SubscriptionAction, type SubscriptionError } from "@/lib/status/subscriptionMessages";

/** Settings from the link in any status email: choose components, or unsubscribe. Opening the page changes nothing. */
export function StatusPreferences({ token, components, initial }: { token: string; components: { id: string; label: string }[]; initial: string[] | null }) {
  const [picked, setPicked] = useState<string[]>(initial ?? components.map((c) => c.id));
  const [state, setState] = useState<"idle" | "busy" | "saved" | "left" | "error">("idle");
  const [failure, setFailure] = useState<{ action: SubscriptionAction; error: SubscriptionError }>({ action: "preferences", error: "unavailable" });
  async function post(body: Record<string, unknown>, ok: "saved" | "left") {
    setState("busy");
    const r = await fetch("/api/status/subscription", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token, ...body }) }).then((x) => x.json()).catch(() => null);
    if (r?.ok) setState(ok);
    else { setFailure({ action: ok === "left" ? "unsubscribe" : "preferences", error: subscriptionError(r) }); setState("error"); }
  }
  if (state === "left") return <p role="status" className="mt-6 text-sm text-zinc-200">Done. You won&apos;t get any more V19 status emails.</p>;
  const toggle = (id: string, on: boolean) => { setState("idle"); setPicked((p) => (on ? [...p, id] : p.filter((x) => x !== id))); };
  return (
    <div className="mt-6 space-y-5">
      <fieldset className="space-y-2">
        <legend className="text-sm font-medium text-white">Email me about</legend>
        {components.map((c) => (
          <label key={c.id} className="flex items-center gap-2 text-sm text-zinc-300">
            <input type="checkbox" checked={picked.includes(c.id)} onChange={(e) => toggle(c.id, e.target.checked)} />
            {c.label}
          </label>
        ))}
        <p className="text-xs text-zinc-400">Incidents that don&apos;t name a component, and general notices, always come through. Leaving every box empty means every component.</p>
      </fieldset>
      <div className="flex flex-wrap gap-2">
        <button type="button" disabled={state === "busy"} onClick={() => void post({ action: "preferences", components: picked }, "saved")} className="rounded-full bg-white px-5 py-2.5 text-sm font-medium text-zinc-950 transition hover:bg-zinc-200 disabled:opacity-50">Save choices</button>
        <button type="button" disabled={state === "busy"} onClick={() => void post({ action: "unsubscribe" }, "left")} className="rounded-full border border-white/15 px-5 py-2.5 text-sm text-zinc-200 transition hover:border-white/30 hover:text-white disabled:opacity-50">Unsubscribe from everything</button>
      </div>
      {state === "saved" && <p role="status" className="text-sm text-zinc-200">Saved.</p>}
      {state === "error" && <p role="alert" className="text-sm text-zinc-200">{subscriptionErrorText(failure.action, failure.error)}</p>}
    </div>
  );
}
