"use client";

import Link from "next/link";
import { useState } from "react";

/**
 * Shown to a signed-out invitee. They can sign in, or create an account for the invited email
 * right here without installing the desktop app first. The email is fixed to the invitation.
 */
export function InviteSignup({ token, email, workspaceLabel, role, roleDescription, inviterName }: { token: string; email: string; workspaceLabel: string; role: string; roleDescription?: string; inviterName?: string | null }) {
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const [accepted, setAccepted] = useState(false);
  const [state, setState] = useState<{ kind: "idle" | "busy" | "sent" } | { kind: "error"; message: string }>({ kind: "idle" });
  const signInHref = `/auth/signin?callbackUrl=${encodeURIComponent(`/accept-invite/${token}`)}`;

  async function create(e: React.FormEvent) {
    e.preventDefault();
    setState({ kind: "busy" });
    try {
      const res = await fetch("/api/auth/signup", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password, name: name.trim() || undefined, inviteToken: token, acceptedTerms: accepted }),
      });
      const body = await res.json().catch(() => null) as { error?: string; verificationRequired?: boolean } | null;
      if (res.ok && body?.verificationRequired) { setState({ kind: "sent" }); setPassword(""); return; }
      if (res.status === 409) { setState({ kind: "error", message: "An account already exists for this email. Sign in instead." }); return; }
      setState({ kind: "error", message: body?.error ?? "The account could not be created. Try again." });
    } catch {
      setState({ kind: "error", message: "The account could not be created. Try again." });
    }
  }

  const input = "mt-1 block w-full rounded-lg border border-white/10 bg-black/30 px-3 py-2 text-sm text-zinc-100";
  return (
    <div className="mx-auto max-w-md px-4 py-16">
      <h1 className="text-xl font-medium text-zinc-100">Join {workspaceLabel}</h1>
      <p className="mt-2 text-sm leading-6 text-zinc-400">{inviterName ? <><span className="text-zinc-200">{inviterName}</span> invited you</> : "You've been invited"} as <span className="text-zinc-200">{role}</span>. The invitation is for <span className="text-zinc-200">{email}</span>.</p>
      {roleDescription && <p className="mt-1 text-xs leading-5 text-zinc-500">{roleDescription}</p>}
      <Link href={signInHref} className="mt-6 inline-flex min-h-10 items-center rounded-full bg-zinc-100 px-4 text-sm font-semibold text-zinc-950 hover:bg-white">I already have an account: sign in</Link>
      {state.kind === "sent" ? (
        <p role="status" className="mt-8 rounded-lg border border-white/10 bg-white/5 p-4 text-sm leading-6 text-zinc-200">Check {email} for a verification link. After you verify, sign in and you&apos;ll come back here to join.</p>
      ) : (
        <form onSubmit={create} className="mt-8 space-y-4 rounded-xl border border-white/10 p-5">
          <h2 className="text-sm font-medium text-zinc-100">New to V19? Create your account</h2>
          <label htmlFor="invite-email" className="block text-xs text-zinc-400">Email<input id="invite-email" name="email" type="email" value={email} readOnly aria-readonly="true" autoComplete="email" className={`${input} text-zinc-400`} /></label>
          <label htmlFor="invite-name" className="block text-xs text-zinc-400">Name (optional, up to 100 characters)<input id="invite-name" name="name" value={name} maxLength={100} onChange={(e) => setName(e.target.value)} autoComplete="name" className={input} /></label>
          <label htmlFor="invite-password" className="block text-xs text-zinc-400">Password (at least 12 characters)<input id="invite-password" name="password" type="password" required minLength={12} maxLength={128} value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" className={input} /></label>
          <label className="flex items-start gap-2 text-xs text-zinc-300"><input type="checkbox" checked={accepted} onChange={(e) => setAccepted(e.target.checked)} className="mt-0.5" required /><span>I accept the <a href="/terms" target="_blank" rel="noreferrer" className="underline underline-offset-2">Terms</a> and <a href="/privacy" target="_blank" rel="noreferrer" className="underline underline-offset-2">Privacy Policy</a></span></label>
          <button type="submit" disabled={state.kind === "busy" || password.length < 12 || !accepted} className="inline-flex min-h-10 items-center rounded-lg bg-zinc-100 px-4 text-sm font-medium text-zinc-950 disabled:opacity-50">{state.kind === "busy" ? "Creating…" : "Create account"}</button>
          {state.kind === "error" && <p role="alert" className="text-xs text-zinc-300">{state.message}</p>}
        </form>
      )}
    </div>
  );
}
