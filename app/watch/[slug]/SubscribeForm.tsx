"use client";
import { useState } from "react";

/** Email incident updates for one status page. Nothing is sent until the address confirms. */
export function SubscribeForm({ slug }: { slug: string }) {
  const [email, setEmail] = useState("");
  const [state, setState] = useState<"idle" | "sending" | "sent" | "error">("idle");
  const [error, setError] = useState("");
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setState("sending");
    const res = await fetch("/api/watch/subscription", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ slug, email }) }).catch(() => null);
    const body = res ? ((await res.json().catch(() => null)) as { ok?: boolean; error?: string } | null) : null;
    if (res?.ok && body?.ok) { setState("sent"); return; }
    setState("error");
    setError(body?.error === "invalid_email" ? "That doesn't look like an email address." : body?.error === "rate_limited" ? "Too many tries. Wait a minute and try again." : "Couldn't send the confirm email right now. Try again later.");
  }
  if (state === "sent") return <p role="status" className="text-sm text-zinc-300">Check your inbox: open the link we sent to start getting incident emails.</p>;
  return (
    <form onSubmit={(e) => void submit(e)} className="flex flex-wrap items-center gap-2">
      <label htmlFor="watch-subscribe" className="sr-only">Email address</label>
      <input id="watch-subscribe" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com" className="min-w-0 flex-1 rounded-lg border border-white/15 bg-transparent px-3 py-2 text-sm text-zinc-100 placeholder:text-zinc-500" />
      <button type="submit" disabled={state === "sending"} className="rounded-lg bg-white px-3 py-2 text-sm font-medium text-black disabled:opacity-60">Email me incidents</button>
      {state === "error" && <p role="alert" className="w-full text-xs text-rose-300">{error}</p>}
    </form>
  );
}
