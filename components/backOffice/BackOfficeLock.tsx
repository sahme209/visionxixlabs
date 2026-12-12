"use client";

/**
 * The back office step-up screen and passkey manager (lib/backOffice). "unlock" mode is shown by
 * the founder and admin layouts when the session has no fresh passkey check; "manage" mode is the
 * Back office → Passkeys page.
 */
import { useCallback, useEffect, useState, type ReactNode } from "react";

type Passkey = { id: string; label: string; createdAt: string; lastUsedAt: string | null };
type Status = { email: string; unlocked: boolean; expiresAtMs: number | null; recoveryAllowed: boolean; passkeys: Passkey[] };

const ERRORS: Record<string, string> = {
  not_configured: "The back office lock isn't configured on this server (NEXTAUTH_URL and NEXTAUTH_SECRET are needed).",
  rate_limited: "Too many tries. Wait a few minutes and try again.",
  unlock_first: "Unlock first, then add the passkey.",
  no_passkey: "No passkey yet. Use the emailed code first, then add one.",
  challenge_expired: "That check expired. Start again.",
  passkey_rejected: "That passkey wasn't accepted. Try again, or use the emailed code.",
  code_invalid: "That code isn't right, or it was already used.",
  authenticator_code_required: "Also enter the current code from your authenticator app.",
  recovery_off: "Recovery by email is switched off (BACK_OFFICE_RECOVERY=off). Use your passkey.",
  email_failed: "The code email couldn't be sent. Try again in a minute.",
  lock_failed: "Other browsers could not be locked just now. Try again; until it works, an unlock elsewhere runs out on its own.",
  not_found: "The back office locked again or your sign-in ended. Reload the page.",
  bad_response: "The server didn't answer properly. Reload the page.",
};

const toB64url = (buf: ArrayBuffer | null) => (buf ? btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "") : null);
const fromB64url = (s: string) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4)), (c) => c.charCodeAt(0));

async function call(action: string, extra: Record<string, unknown> = {}): Promise<Record<string, unknown>> {
  const res = await fetch("/api/back-office", { method: "POST", headers: { "Content-Type": "application/json" }, credentials: "same-origin", body: JSON.stringify({ action, ...extra }) });
  if (res.status === 404) return { ok: false, error: "not_found" };
  return (await res.json().catch(() => ({ ok: false, error: "bad_response" }))) as Record<string, unknown>;
}

function message(error: unknown): string {
  return (typeof error === "string" && ERRORS[error]) || "Something went wrong. Reload and try again.";
}

export function BackOfficeLock({ mode }: { mode: "unlock" | "manage" }) {
  const [status, setStatus] = useState<Status | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [codeSent, setCodeSent] = useState(false);
  const [code, setCode] = useState("");
  const [authCode, setAuthCode] = useState("");
  const [label, setLabel] = useState("");
  const [removing, setRemoving] = useState<string | null>(null);

  const load = useCallback(() => call("status").then((r) => {
    if (r.ok) setStatus(r as unknown as Status);
    else setError(message(r.error));
  }), []);
  useEffect(() => { void load(); }, [load]);

  const run = async (fn: () => Promise<void>) => {
    setBusy(true); setError(null); setNote(null);
    try { await fn(); } catch { setError("The passkey prompt was closed or isn't supported in this browser."); } finally { setBusy(false); }
  };

  const unlockWithPasskey = () => run(async () => {
    const o = await call("passkey_options", { purpose: "authenticate" });
    if (!o.ok) { setError(message(o.error)); return; }
    const opts = o.options as { challenge: string; rpId: string; allowCredentials: { id: string; type: "public-key" }[]; timeout: number };
    const cred = (await navigator.credentials.get({ publicKey: { challenge: fromB64url(opts.challenge), rpId: opts.rpId, allowCredentials: opts.allowCredentials.map((c) => ({ type: c.type, id: fromB64url(c.id) })), userVerification: "required", timeout: opts.timeout } })) as PublicKeyCredential | null;
    if (!cred) { setError("No passkey was chosen."); return; }
    const resp = cred.response as AuthenticatorAssertionResponse;
    const r = await call("passkey_authenticate", { credential: { credentialId: toB64url(cred.rawId), clientDataJSON: toB64url(resp.clientDataJSON), authenticatorData: toB64url(resp.authenticatorData), signature: toB64url(resp.signature) } });
    if (r.ok) window.location.reload(); else setError(message(r.error));
  });

  const addPasskey = () => run(async () => {
    const o = await call("passkey_options", { purpose: "register" });
    if (!o.ok) { setError(message(o.error)); return; }
    const opts = o.options as { challenge: string; rp: { id: string; name: string }; user: { id: string; name: string; displayName: string }; pubKeyCredParams: { type: "public-key"; alg: number }[]; excludeCredentials: { id: string; type: "public-key" }[]; timeout: number };
    const cred = (await navigator.credentials.create({ publicKey: { challenge: fromB64url(opts.challenge), rp: opts.rp, user: { ...opts.user, id: fromB64url(opts.user.id) }, pubKeyCredParams: opts.pubKeyCredParams, excludeCredentials: opts.excludeCredentials.map((c) => ({ type: c.type, id: fromB64url(c.id) })), authenticatorSelection: { userVerification: "required", residentKey: "preferred" }, attestation: "none", timeout: opts.timeout } })) as PublicKeyCredential | null;
    if (!cred) { setError("No passkey was created."); return; }
    const resp = cred.response as AuthenticatorAttestationResponse;
    if (typeof resp.getPublicKey !== "function" || typeof resp.getAuthenticatorData !== "function") { setError("This browser can't add passkeys here. Use a current Safari, Chrome, Edge or Firefox."); return; }
    const r = await call("passkey_register", { label: label || navigator.platform || "Passkey", credential: { credentialId: toB64url(cred.rawId), clientDataJSON: toB64url(resp.clientDataJSON), authenticatorData: toB64url(resp.getAuthenticatorData()), publicKey: toB64url(resp.getPublicKey()), publicKeyAlgorithm: resp.getPublicKeyAlgorithm() } });
    if (r.ok) { setLabel(""); setNote("Passkey added. From now on the back office opens with it."); await load(); } else setError(message(r.error));
  });

  const sendCode = () => run(async () => {
    const r = await call("recovery_send");
    if (r.ok) { setCodeSent(true); setNote(`A one-time code was emailed to ${status?.email ?? "your owner address"}.`); } else setError(message(r.error));
  });

  const submitCode = () => run(async () => {
    const r = await call("recovery_finish", { code, authenticatorCode: authCode || null });
    if (r.ok) window.location.reload(); else setError(message(r.error));
  });

  const remove = (id: string) => run(async () => {
    const r = await call("passkey_remove", { id });
    setRemoving(null);
    if (r.ok) { setNote("Passkey removed. Every other browser was locked; this one stays open."); await load(); } else setError(message(r.error));
  });

  const lock = () => run(async () => { await call("lock"); window.location.reload(); });

  const lockEverywhere = () => run(async () => {
    const r = await call("lock_everywhere");
    if (r.ok) window.location.reload(); else setError(message(r.error));
  });

  // When the unlock runs out, say so at once instead of letting the next click fail.
  const expiresAtMs = mode === "manage" ? status?.expiresAtMs ?? null : null;
  const [expired, setExpired] = useState(false);
  useEffect(() => {
    if (expiresAtMs === null) return;
    const timer = window.setTimeout(() => setExpired(true), Math.max(0, expiresAtMs - Date.now()));
    return () => window.clearTimeout(timer);
  }, [expiresAtMs]);

  const hasPasskey = (status?.passkeys.length ?? 0) > 0;

  return (
    <Shell fullPage={mode === "unlock"}>
      <div>
        <h1 className="text-xl font-semibold text-white">{mode === "unlock" ? "Unlock the back office" : "Back office passkeys"}</h1>
        <p className="mt-2 text-sm text-zinc-400">
          {mode === "unlock"
            ? hasPasskey
              ? "Confirm it's you with your passkey. The back office stays unlocked in this browser for a short time, then asks again."
              : "No passkey yet. Get a one-time code by email, then add a passkey so only your device can open the back office."
            : "Passkeys that can unlock the founder console and admin pages. Each change emails you and is in the audit log."}
        </p>
      </div>

      {status && mode === "unlock" && hasPasskey && (
        <button type="button" disabled={busy} onClick={unlockWithPasskey} className="h-10 rounded-md bg-white px-4 text-sm font-medium text-black disabled:opacity-60">Unlock with passkey</button>
      )}

      {status && mode === "unlock" && (!hasPasskey || status.recoveryAllowed) && (
        <section className="grid gap-2 rounded-xl border border-white/10 p-4">
          <h2 className="text-sm font-medium text-white">{hasPasskey ? "Lost your passkey?" : "Email me a code"}</h2>
          {!codeSent ? (
            <button type="button" disabled={busy} onClick={sendCode} className={`h-9 rounded-md px-3 text-sm ${hasPasskey ? "border border-white/15 text-zinc-200" : "bg-white font-medium text-black"} disabled:opacity-60`}>Send a one-time code</button>
          ) : (
            <form className="grid gap-2" onSubmit={(e) => { e.preventDefault(); void submitCode(); }}>
              <label className="grid gap-1 text-xs text-zinc-400">Code from the email
                <input inputMode="numeric" autoComplete="one-time-code" value={code} onChange={(e) => setCode(e.target.value)} className="h-9 rounded-md border border-white/15 bg-transparent px-2 text-sm text-white" />
              </label>
              {hasPasskey && (
                <label className="grid gap-1 text-xs text-zinc-400">Authenticator app code (if you use two-step sign-in)
                  <input inputMode="numeric" autoComplete="one-time-code" value={authCode} onChange={(e) => setAuthCode(e.target.value)} className="h-9 rounded-md border border-white/15 bg-transparent px-2 text-sm text-white" />
                </label>
              )}
              <button type="submit" disabled={busy || code.replace(/\D/g, "").length !== 8} className="h-9 rounded-md bg-white px-3 text-sm font-medium text-black disabled:opacity-60">Unlock</button>
            </form>
          )}
        </section>
      )}

      {status && mode === "manage" && (
        <section className="grid gap-3">
          <ul className="grid gap-2">
            {status.passkeys.map((p) => (
              <li key={p.id} className="flex items-center justify-between gap-3 rounded-lg border border-white/10 px-3 py-2 text-sm">
                <span><span className="text-white">{p.label}</span><span className="block text-xs text-zinc-500">Added {new Date(p.createdAt).toLocaleDateString()} · {p.lastUsedAt ? `last used ${new Date(p.lastUsedAt).toLocaleString()}` : "not used yet"}</span></span>
                {removing === p.id ? (
                  <span className="flex shrink-0 items-center gap-2">
                    <button type="button" disabled={busy} onClick={() => remove(p.id)} className="h-8 rounded-md bg-white px-2.5 text-xs font-medium text-black disabled:opacity-60">Remove it</button>
                    <button type="button" disabled={busy} onClick={() => setRemoving(null)} className="h-8 rounded-md border border-white/15 px-2.5 text-xs text-zinc-200 disabled:opacity-60">Keep</button>
                  </span>
                ) : (
                  <button type="button" disabled={busy} aria-label={`Remove passkey ${p.label}`} onClick={() => setRemoving(p.id)} className="h-8 shrink-0 rounded-md border border-white/15 px-2.5 text-xs text-zinc-200 disabled:opacity-60">Remove</button>
                )}
              </li>
            ))}
            {status.passkeys.length === 0 && <li className="rounded-lg border border-dashed border-white/15 px-3 py-3 text-sm text-zinc-400">No passkey yet. Add one now: until you do, the back office unlocks with an emailed code.</li>}
          </ul>
          <div className="flex gap-2">
            <input value={label} onChange={(e) => setLabel(e.target.value)} placeholder="Name, e.g. MacBook Touch ID" maxLength={60} className="h-9 flex-1 rounded-md border border-white/15 bg-transparent px-2 text-sm text-white" />
            <button type="button" disabled={busy} onClick={addPasskey} className="h-9 rounded-md bg-white px-3 text-sm font-medium text-black disabled:opacity-60">Add a passkey</button>
          </div>
          {removing && (
            <p role="status" className="text-xs text-zinc-400">
              {status.passkeys.length === 1 ? "This is your only passkey. Without it the back office opens with an emailed code until you add another." : "Any browser unlocked with this passkey is locked at once. This browser stays open."}
            </p>
          )}
          <div className="grid gap-2 border-t border-white/10 pt-4">
            <p role="status" className="text-sm text-zinc-300">
              {expired
                ? "This browser has locked again."
                : status.expiresAtMs
                  ? `Unlocked in this browser until ${new Date(status.expiresAtMs).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}.`
                  : "This browser is locked."}
            </p>
            <div className="flex flex-wrap gap-2">
              {expired ? (
                <button type="button" onClick={() => window.location.reload()} className="h-9 rounded-md bg-white px-3 text-sm font-medium text-black">Unlock again</button>
              ) : (
                <button type="button" disabled={busy} onClick={lock} className="h-9 rounded-md border border-white/15 px-3 text-sm text-zinc-200 disabled:opacity-60">Lock this browser</button>
              )}
              <button type="button" disabled={busy} onClick={lockEverywhere} className="h-9 rounded-md border border-white/15 px-3 text-sm text-zinc-200 disabled:opacity-60">Lock every browser</button>
            </div>
            <p className="text-xs text-zinc-500">Lock every browser ends every unlock at once, this one included. Use it if a laptop is lost or something looks wrong.</p>
          </div>
        </section>
      )}

      {note && <p role="status" className="text-sm text-zinc-300">{note}</p>}
      {error && <p role="alert" className="text-sm text-zinc-200">{error}</p>}
    </Shell>
  );
}

/** Unlock is a page of its own; manage sits as a card beside "Who tried to get in". */
function Shell({ fullPage, children }: { fullPage: boolean; children: ReactNode }) {
  return fullPage
    ? <main className="mx-auto flex min-h-[70vh] max-w-md flex-col justify-center gap-5 px-5 py-12 text-zinc-200">{children}</main>
    : <section className="flex flex-col gap-5 rounded-xl border border-white/10 p-5 text-zinc-200">{children}</section>;
}
