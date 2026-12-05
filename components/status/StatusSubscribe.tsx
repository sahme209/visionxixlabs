"use client";
import { useState } from "react";

const ERRORS: Record<string, string> = {
  invalid_email: "That doesn't look like an email address.",
  rate_limited: "Too many tries. Please wait a minute.",
  unavailable: "Couldn't send the confirm email right now. Try again later, or use the feed.",
};

/** "Email me about incidents": sends a confirm link; nothing else is sent until it is opened. */
export function StatusSubscribe() {
  const [email, setEmail] = useState("");
  const [state, setState] = useState<"idle" | "busy" | "sent">("idle");
  const [error, setError] = useState<string | null>(null);
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setState("busy"); setError(null);
    const r = await fetch("/api/status/subscribe", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email }) }).then((x) => x.json()).catch(() => null);
    if (r?.ok) { setState("sent"); return; }
    setState("idle"); setError(ERRORS[r?.error] ?? ERRORS.unavailable);
  }
  if (state === "sent") return <p role="status" className="mt-3 text-sm text-zinc-200">Check your inbox for a confirm link. Nothing is sent until you open it.</p>;
  return (
    <form onSubmit={submit} className="mt-3 space-y-2">
      <label htmlFor="status-email" className="sr-only">Email address</label>
      <div className="flex gap-2">
        <input id="status-email" type="email" required maxLength={254} autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@company.com" className="min-w-0 flex-1 rounded-lg border border-white/10 bg-black/30 px-3 py-1.5 text-sm text-zinc-100 placeholder:text-zinc-600 focus:border-white/40 focus:outline-none" />
        <button type="submit" disabled={state === "busy"} className="rounded-lg bg-zinc-100 px-3 py-1.5 text-sm font-medium text-zinc-950 disabled:opacity-50">Subscribe</button>
      </div>
      {error && <p role="alert" className="text-xs text-rose-300">{error}</p>}
    </form>
  );
}
