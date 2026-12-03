"use client";
import { useEffect, useRef, useState } from "react";
import { signIn } from "next-auth/react";

/** Exchanges the one-time ticket from the URL fragment for a normal session, then clears the fragment. */
export default function CompanySignInComplete() {
  const started = useRef(false);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    const params = new URLSearchParams(window.location.hash.slice(1));
    history.replaceState(null, "", window.location.pathname);
    const ticket = params.get("ticket");
    const raw = params.get("callbackUrl") ?? "/control";
    const callbackUrl = raw.startsWith("/") && !raw.startsWith("//") && !raw.includes("\\") ? raw : "/control";
    if (!ticket) { queueMicrotask(() => setFailed(true)); return; }
    // In a fresh browser the session check and this sign-in can each set a different CSRF cookie,
    // and the loser is refused before the ticket is read. The ticket is only spent once the
    // sign-in is accepted, so retrying after the cookie settles is safe.
    const attempt = async (left: number): Promise<void> => {
      const r = await signIn("sso-ticket", { ticket, callbackUrl, redirect: false });
      if (r?.ok && !r.error && !String(r.url ?? "").includes("csrf=true")) { window.location.assign(callbackUrl); return; }
      if (left > 0 && String(r?.url ?? "").includes("csrf=true")) { await new Promise((done) => setTimeout(done, 400)); return attempt(left - 1); }
      setFailed(true);
    };
    attempt(2).catch(() => setFailed(true));
  }, []);
  return (
    <main className="flex min-h-screen items-center justify-center bg-[#111] px-4 text-zinc-100">
      <p role="status" className="text-xs text-zinc-300">
        {failed ? <>Company sign-in expired or was already used. <a href="/auth/sso" className="underline underline-offset-2">Try again</a>.</> : "Signing you in…"}
      </p>
    </main>
  );
}
