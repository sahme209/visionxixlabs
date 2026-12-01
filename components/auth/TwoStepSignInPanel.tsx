"use client";

import { useEffect, useState } from "react";

/** Turn two-step sign-in on or off for your own password account. */
export function TwoStepSignInPanel() {
  const [status, setStatus] = useState<{ enabled: boolean; recoveryCodesLeft: number; passwordAccount: boolean } | null>(null);
  const [setup, setSetup] = useState<{ secret: string; otpauthUri: string } | null>(null);
  const [recovery, setRecovery] = useState<string[] | null>(null);
  const [code, setCode] = useState("");
  const [note, setNote] = useState("");
  const load = async () => { try { const res = await fetch("/api/account/mfa", { cache: "no-store" }); const body = await res.json(); if (res.ok && body.ok) setStatus(body.data); } catch { /* hidden when unavailable */ } };
  useEffect(() => { void load(); }, []);
  if (!status || !status.passwordAccount) return null;
  async function post(payload: Record<string, unknown>) {
    setNote("");
    const res = await fetch("/api/account/mfa", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) }).catch(() => null);
    const body = res ? await res.json().catch(() => null) : null;
    return { ok: Boolean(res?.ok && body?.ok), body };
  }
  const messages: Record<string, string> = { mfa_code_invalid: "That code didn't work. Use the newest code from the app.", too_many_attempts: "Too many tries. Wait a few minutes.", mfa_unavailable: "Two-step sign-in isn't available right now." };
  return (
    <section className="mt-6 rounded-xl border border-white/8 bg-[#171717] p-6" aria-labelledby="two-step-heading">
      <h2 id="two-step-heading" className="text-base font-medium">Two-step sign-in</h2>
      <p className="mt-2 max-w-2xl text-xs leading-6 text-zinc-400">When you sign in with your password, also enter a code from an authenticator app such as 1Password, Google Authenticator or Microsoft Authenticator. Google, GitHub and company sign-in use your provider&apos;s own protection.</p>
      {status.enabled && !recovery && (
        <div className="mt-4 text-sm">
          <p className="text-zinc-200">On. {status.recoveryCodesLeft} recovery code{status.recoveryCodesLeft === 1 ? "" : "s"} left.</p>
          <form className="mt-3 flex flex-wrap items-center gap-2" onSubmit={async (e) => { e.preventDefault(); const r = await post({ action: "disable", code }); if (r.ok) { setCode(""); setNote("Two-step sign-in is off."); void load(); } else setNote(messages[r.body?.error] ?? "Couldn't turn it off."); }}>
            <label htmlFor="mfa-off-code" className="text-xs text-zinc-400">Code to turn it off</label>
            <input id="mfa-off-code" value={code} onChange={(e) => setCode(e.target.value)} autoComplete="one-time-code" className="rounded-md border border-white/10 bg-black/30 px-2 py-1 text-sm text-zinc-100" />
            <button type="submit" className="rounded-md border border-white/10 px-3 py-1 text-xs text-zinc-200 hover:bg-white/5">Turn off</button>
          </form>
        </div>
      )}
      {!status.enabled && !setup && (
        <button type="button" className="mt-4 rounded-md border border-white/10 px-3 py-1.5 text-xs text-zinc-100 hover:bg-white/5" onClick={async () => { const r = await post({ action: "start" }); if (r.ok) setSetup(r.body.data); else setNote(messages[r.body?.error] ?? "Couldn't start setup."); }}>Set up two-step sign-in</button>
      )}
      {setup && !recovery && (
        <div className="mt-4 text-sm">
          <p className="text-zinc-300">In your authenticator app, add an account and enter this key, or open the link on your phone:</p>
          <p className="mt-2 break-all font-mono text-xs text-zinc-100">{setup.secret.match(/.{1,4}/g)?.join(" ")}</p>
          <a href={setup.otpauthUri} className="mt-1 inline-block text-xs underline underline-offset-2">Open in authenticator app</a>
          <form className="mt-3 flex flex-wrap items-center gap-2" onSubmit={async (e) => { e.preventDefault(); const r = await post({ action: "confirm", code }); if (r.ok) { setCode(""); setRecovery(r.body.data.recoveryCodes); setSetup(null); void load(); } else setNote(messages[r.body?.error] ?? "Couldn't turn it on."); }}>
            <label htmlFor="mfa-on-code" className="text-xs text-zinc-400">Code from the app</label>
            <input id="mfa-on-code" value={code} onChange={(e) => setCode(e.target.value)} inputMode="numeric" autoComplete="one-time-code" className="rounded-md border border-white/10 bg-black/30 px-2 py-1 text-sm text-zinc-100" />
            <button type="submit" className="rounded-md border border-white/10 px-3 py-1 text-xs text-zinc-200 hover:bg-white/5">Turn on</button>
          </form>
        </div>
      )}
      {recovery && (
        <div className="mt-4 text-sm">
          <p className="text-zinc-200">Two-step sign-in is on. Save these recovery codes somewhere safe. Each works once if you lose your phone, and they won&apos;t be shown again.</p>
          <ul className="mt-2 grid grid-cols-2 gap-1 font-mono text-xs text-zinc-100 sm:grid-cols-5">{recovery.map((c) => <li key={c}>{c}</li>)}</ul>
          <button type="button" className="mt-3 rounded-md border border-white/10 px-3 py-1 text-xs text-zinc-200 hover:bg-white/5" onClick={() => setRecovery(null)}>I saved them</button>
        </div>
      )}
      {note && <p aria-live="polite" className="mt-2 text-xs text-zinc-300">{note}</p>}
    </section>
  );
}
