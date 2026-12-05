"use client";
import { useState } from "react";

const DONE: Record<string, string> = {
  thanks: "Thanks, that's recorded. Glad it's sorted.",
  unchanged: "Thanks, your answer was already recorded.",
  reopened: "Thanks. V19 Support has read what's still wrong and sent you a new answer by email.",
  escalated: "Thanks. Because this still isn't solved, V19 Support has passed the whole conversation to a person on our team. They'll reply by email.",
};
const ERRORS: Record<string, string> = {
  invalid: "This link has expired or isn't valid. Reply to the V19 Support email instead; it reads every reply.",
  needs_comment: "Please tell us in a few words what's still wrong, so the next answer can fix it.",
  rate_limited: "Too many tries from this network. Wait a minute and try again.",
};

/** "Did this solve it?" Two explicit choices; loading the page records nothing. */
export function RateAnswer({ token, alreadyRated }: { token: string; alreadyRated: "solved" | "not_solved" | null }) {
  const [choice, setChoice] = useState<"solved" | "not_solved" | null>(null);
  const [comment, setComment] = useState("");
  const [state, setState] = useState<"idle" | "busy" | "done" | "error">("idle");
  const [message, setMessage] = useState<string | null>(null);

  async function send(value: "solved" | "not_solved") {
    setState("busy"); setMessage(null);
    try {
      const res = await fetch("/api/support/rate", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token, value, comment: value === "not_solved" ? comment : "" }) });
      const data = await res.json().catch(() => null);
      if (data?.ok && DONE[String(data.result)]) { setState("done"); setMessage(DONE[String(data.result)]); return; }
      setState("error"); setMessage(ERRORS[String(data?.error)] ?? "That didn't go through. Nothing changed; try again.");
    } catch { setState("error"); setMessage("Network error. Nothing changed; try again."); }
  }

  if (state === "done") return <p role="status" className="mt-6 rounded-lg border border-emerald-400/20 bg-emerald-400/5 px-3 py-2 text-sm text-emerald-200">{message}</p>;
  return (
    <div className="mt-6 space-y-4">
      {alreadyRated && <p className="text-xs text-zinc-500">You already answered &ldquo;{alreadyRated === "solved" ? "Yes, solved" : "No, not yet"}&rdquo;. You can change it below.</p>}
      <div className="flex flex-wrap gap-3">
        <button type="button" onClick={() => { setChoice("solved"); void send("solved"); }} disabled={state === "busy"} className="rounded-lg bg-white px-4 py-2 text-sm font-medium text-black hover:bg-zinc-200 disabled:opacity-60">Yes, it&apos;s solved</button>
        <button type="button" onClick={() => setChoice("not_solved")} disabled={state === "busy"} aria-expanded={choice === "not_solved"} className="rounded-lg border border-white/20 px-4 py-2 text-sm font-medium text-white hover:bg-white/5 disabled:opacity-60">No, not yet</button>
      </div>
      {choice === "not_solved" && (
        <form onSubmit={(e) => { e.preventDefault(); void send("not_solved"); }} className="space-y-3">
          <label htmlFor="rate-comment" className="block text-sm text-zinc-300">What&apos;s still wrong?</label>
          <textarea id="rate-comment" value={comment} onChange={(e) => setComment(e.target.value)} rows={4} maxLength={2000} required minLength={5} className="w-full rounded-lg border border-white/15 bg-black/40 px-3 py-2 text-sm text-white placeholder:text-zinc-500 focus:border-white/40 focus:outline-none" placeholder="For example: the reset link says it has expired." />
          <p className="text-xs text-zinc-500">Please don&apos;t include passwords, codes or keys.</p>
          <button type="submit" disabled={state === "busy"} className="rounded-lg bg-white px-4 py-2 text-sm font-medium text-black hover:bg-zinc-200 disabled:opacity-60">{state === "busy" ? "Sending…" : "Send"}</button>
        </form>
      )}
      {message && <p role="alert" className="text-sm text-rose-300">{message}</p>}
    </div>
  );
}
