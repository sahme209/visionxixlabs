"use client";
import { useState } from "react";
import Link from "next/link";

const input = "block w-full rounded-lg border border-white/8 bg-white/4 px-3.5 py-2.5 text-sm text-white placeholder:text-zinc-400 outline-hidden focus:border-white/30 focus:ring-2 focus:ring-white/15";

export function ResetPasswordClient({ token }: { token: string | null }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [state, setState] = useState<"idle" | "busy" | "sent" | "done">("idle");
  const [error, setError] = useState<string | null>(null);

  async function request(e: React.FormEvent) {
    e.preventDefault(); setState("busy"); setError(null);
    const res = await fetch("/api/auth/password-reset", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email }) }).catch(() => null);
    if (res && res.status === 503) { setState("idle"); setError("Password reset isn't available right now. Please try again shortly."); return; }
    setState("sent");
  }
  async function reset(e: React.FormEvent) {
    e.preventDefault(); setError(null);
    if (password.length < 12) { setError("Use at least 12 characters."); return; }
    if (password !== confirm) { setError("The two passwords don't match."); return; }
    setState("busy");
    const res = await fetch("/api/auth/password-reset/confirm", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token, password }) }).catch(() => null);
    const data = await res?.json().catch(() => null);
    if (data?.ok) { setState("done"); return; }
    setState("idle");
    setError(data?.error === "invalid_or_expired" ? "This reset link has expired or was already used. Request a new one below." : "That didn't work. Please try again.");
  }

  return (
    <main className="mx-auto flex min-h-[70vh] max-w-sm flex-col justify-center px-4 py-16 text-zinc-200">
      <h1 className="text-xl font-semibold text-white">{token ? "Choose a new password" : "Reset your password"}</h1>
      {state === "done" ? (
        <p role="status" className="mt-4 text-sm text-zinc-300">Your password is changed. <Link href="/auth/signin" className="text-white underline">Sign in</Link> with it now.</p>
      ) : state === "sent" ? (
        <p role="status" className="mt-4 text-sm text-zinc-300">If there&apos;s a V19 account that signs in with a password at that address, a reset link is on its way. It works once and expires in 1 hour. If you sign in with Google, GitHub or GitLab, use that button on the sign-in page instead.</p>
      ) : token ? (
        <form onSubmit={reset} className="mt-6 space-y-3">
          <label className="block text-sm text-zinc-300" htmlFor="pw">New password (at least 12 characters)</label>
          <input id="pw" type="password" autoComplete="new-password" required minLength={12} maxLength={128} value={password} onChange={(e) => setPassword(e.target.value)} className={input} />
          <label className="block text-sm text-zinc-300" htmlFor="pw2">Type it again</label>
          <input id="pw2" type="password" autoComplete="new-password" required value={confirm} onChange={(e) => setConfirm(e.target.value)} className={input} />
          <button disabled={state === "busy"} className="w-full rounded-lg bg-white px-4 py-2 text-sm font-medium text-black disabled:opacity-60">{state === "busy" ? "Saving…" : "Set new password"}</button>
        </form>
      ) : (
        <form onSubmit={request} className="mt-6 space-y-3">
          <label className="block text-sm text-zinc-300" htmlFor="email">Your account email</label>
          <input id="email" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} className={input} />
          <button disabled={state === "busy"} className="w-full rounded-lg bg-white px-4 py-2 text-sm font-medium text-black disabled:opacity-60">{state === "busy" ? "Sending…" : "Email me a reset link"}</button>
        </form>
      )}
      {error && <p role="alert" className="mt-3 text-sm text-rose-300">{error}</p>}
      {token && state !== "done" && <p className="mt-6 text-xs text-zinc-500"><Link href="/auth/reset-password" className="underline">Request a new link</Link></p>}
    </main>
  );
}
