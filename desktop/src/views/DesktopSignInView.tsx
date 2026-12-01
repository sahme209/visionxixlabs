import { DESKTOP_PRODUCT_NAME } from "../lib/desktopMetadata";
import { useEffect, useRef, useState } from "react";
import { retrySavedDesktopSignIn } from "../lib/activeDesktopCredential";
import { signInWithBrowser } from "../lib/desktopPairing";
import { verifyAndSaveApiKey } from "../lib/apiKeyStore";
import { desktopClient, type VerifiedDesktopIdentity } from "../lib/desktopClient";
import { plainError } from "../lib/errorMessages";

function serviceHost(): string {
  try { return new URL(desktopClient.config.apiBase).host; } catch { return "visionxixlabs.com"; }
}

export function DesktopSignInView({
  onSignedIn,
  initialError,
  canRetrySavedSignIn = false,
}: {
  onSignedIn: (identity: VerifiedDesktopIdentity) => void;
  initialError?: string | null;
  canRetrySavedSignIn?: boolean;
}) {
  const [state, setState] = useState<"idle" | "opening" | "waiting" | "saving" | "retrying">("idle");
  const [error, setError] = useState<string | null>(initialError ?? null);
  const [notice, setNotice] = useState<string | null>(null);
  const [retryAvailable, setRetryAvailable] = useState(canRetrySavedSignIn);
  const [apiKey, setApiKey] = useState("");
  const [checkingKey, setCheckingKey] = useState(false);
  const browserSignIn = useRef<AbortController | null>(null);
  const committing = useRef(false);

  useEffect(() => () => {
    browserSignIn.current?.abort();
    browserSignIn.current = null;
  }, []);

  async function continueInBrowser(intent: "sign_in" | "sign_up") {
    if (browserSignIn.current || checkingKey) return;
    setError(null);
    setNotice(null);
    setState("opening");
    const controller = new AbortController();
    browserSignIn.current = controller;
    committing.current = false;
    try {
      const isCurrent = () => browserSignIn.current === controller && !controller.signal.aborted;
      const identity = await signInWithBrowser(intent, () => { if (isCurrent()) setState("waiting"); }, controller.signal, () => {
        if (isCurrent()) { committing.current = true; setState("saving"); }
      }, (next) => { if (isCurrent()) setNotice(next); });
      if (!isCurrent()) return;
      onSignedIn(identity);
    } catch (cause) {
      if (browserSignIn.current !== controller || controller.signal.aborted) return;
      setState("idle");
      if (cause instanceof DOMException && cause.name === "AbortError") return;
      setError(cause instanceof Error ? cause.message : "Sign-in failed.");
    } finally {
      if (browserSignIn.current === controller) { browserSignIn.current = null; committing.current = false; setNotice(null); }
    }
  }

  async function retrySavedSignIn() {
    if (browserSignIn.current || checkingKey) return;
    const controller = new AbortController();
    browserSignIn.current = controller;
    setState("retrying"); setError(null);
    try {
      const result = await retrySavedDesktopSignIn(controller.signal);
      if (browserSignIn.current !== controller || controller.signal.aborted) return;
      if (result.ok) { onSignedIn(result.data); return; }
      setRetryAvailable(result.failureKind === "unavailable");
      if (result.failureKind !== "canceled") setError(plainError(result.error));
    } finally {
      if (browserSignIn.current === controller) { browserSignIn.current = null; setState("idle"); }
    }
  }

  function cancelBrowserSignIn() {
    if (committing.current) return;
    browserSignIn.current?.abort();
    browserSignIn.current = null;
    setState("idle");
    setError(null);
  }

  async function signInWithKey() {
    if (browserSignIn.current || checkingKey) return;
    const controller = new AbortController();
    browserSignIn.current = controller;
    committing.current = false;
    const isCurrent = () => browserSignIn.current === controller && !controller.signal.aborted;
    setError(null);
    setCheckingKey(true);
    try {
      const identity = await verifyAndSaveApiKey(apiKey, controller.signal, () => {
        if (isCurrent()) { committing.current = true; setState("saving"); }
      });
      if (!isCurrent()) return;
      setApiKey("");
      onSignedIn(identity);
    } catch (cause) {
      if (!isCurrent()) return;
      setError(cause instanceof Error ? cause.message : "The workspace key could not be verified.");
    } finally {
      if (browserSignIn.current === controller) {
        browserSignIn.current = null;
        committing.current = false;
        setCheckingKey(false);
        setState("idle");
      }
    }
  }

  return (
    <main className="desktop-entry h-screen w-full bg-axiom-bg text-white flex flex-col px-6 py-10 relative overflow-y-auto">
      <div className="desktop-entry-panel relative m-auto w-full max-w-[420px] shrink-0 text-center">
        <img src="/brand/v19-wordmark.svg" alt={DESKTOP_PRODUCT_NAME} className="mb-8 h-10 w-[128px] shrink-0 object-contain" />
        <h1 className="mt-3 text-[28px] font-medium leading-[1.15] tracking-[-0.03em]">Deployment control, from request to closure.</h1>
        <p className="mx-auto mt-3 max-w-sm text-[14px] leading-6 text-zinc-500">
          Sign in through your system browser, then return here automatically. Your workspace access is verified before operational data loads.
        </p>
        {error && <div role="alert" className="mt-5 rounded-xl border border-red-500/20 bg-red-500/8 p-3.5 text-left text-xs leading-5 text-red-200">{error}</div>}
        {retryAvailable && <button type="button" disabled={state !== "idle" || checkingKey} onClick={() => void retrySavedSignIn()} className="mt-5 w-full rounded-xl border border-white/10 px-5 py-3 text-sm text-zinc-200 disabled:opacity-60">Retry saved sign-in</button>}
        <div className="mt-8 rounded-2xl border border-white/8 bg-white/2 p-1.5 shadow-[0_1px_0_rgba(255,255,255,0.03)_inset]">
          <button
            type="button"
            onClick={() => void continueInBrowser("sign_in")}
            disabled={state !== "idle" || checkingKey}
            className="group relative w-full rounded-xl bg-white px-5 py-3.5 text-sm font-semibold text-black transition-all duration-150 hover:bg-zinc-100 hover:shadow-[0_4px_20px_rgba(255,255,255,0.12)] active:scale-[0.99] disabled:opacity-60 disabled:active:scale-100"
          >
            <span className="inline-flex items-center justify-center gap-2">
              {state !== "idle" && <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-black/20 border-t-black/70" aria-hidden />}
              {state === "retrying" ? "Checking saved sign-in…" : state === "saving" ? "Saving secure sign-in…" : state === "opening" ? "Opening secure browser…" : state === "waiting" ? "Waiting for browser approval…" : "Log in"}
            </span>
          </button>
          <button type="button" onClick={() => void continueInBrowser("sign_up")} disabled={state !== "idle" || checkingKey} className="mt-1.5 w-full rounded-xl px-5 py-3.5 text-sm font-medium text-zinc-200 transition-colors duration-150 hover:bg-white/6 disabled:opacity-60">
            Create account
          </button>
        </div>
        {state === "waiting" && notice && (
          <p role="status" className="mt-3 rounded-xl border border-amber-300/20 bg-amber-300/5 px-4 py-3 text-left text-xs leading-5 text-amber-100">{notice}</p>
        )}
        {(state === "opening" || state === "waiting" || state === "retrying") && (
          <button type="button" onClick={cancelBrowserSignIn} className="mt-3 w-full rounded-xl px-5 py-2 text-sm font-medium text-zinc-500 transition-colors hover:bg-white/4 hover:text-white">
            Cancel
          </button>
        )}
        <p className="mt-5 text-xs leading-5 text-zinc-400">Both options open {serviceHost()} in your default browser. {DESKTOP_PRODUCT_NAME} never embeds your identity-provider password.</p>
        <details className="group mt-6 rounded-xl border border-white/6 bg-white/1.5 p-4 text-left transition-colors open:border-white/9 open:bg-white/2.5">
          <summary className="cursor-pointer text-xs font-medium text-zinc-500 transition-colors group-hover:text-zinc-300">Enterprise recovery sign-in</summary>
          <p className="mt-3 text-xs leading-5 text-zinc-400">For administrator-issued recovery access only. The workspace must still have an active approved pilot or commercial entitlement.</p>
          <label htmlFor="workspace-key" className="mt-3 block text-xs font-medium text-zinc-300">Workspace API key</label>
          <input id="workspace-key" type="password" autoComplete="off" spellCheck={false} value={apiKey} onChange={(event) => { setApiKey(event.target.value); setError(null); }} onKeyDown={(event) => { if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return; if (event.key === "Enter" && apiKey.trim() && !checkingKey && state === "idle") void signInWithKey(); }} placeholder="vxlk_live_…" className="mt-2 w-full rounded-xl border border-white/10 bg-black/30 px-4 py-3 text-sm font-mono text-white outline-hidden placeholder:text-zinc-400 transition-colors focus:border-zinc-300/60 focus:ring-2 focus:ring-zinc-300/20" />
          <button type="button" onClick={() => void signInWithKey()} disabled={!apiKey.trim() || checkingKey || state !== "idle"} className="mt-3 w-full rounded-full border border-white/10 bg-white/5 px-5 py-3 text-sm font-semibold text-zinc-100 transition-colors hover:bg-white/9 disabled:cursor-not-allowed disabled:opacity-50">
            {checkingKey ? "Verifying workspace…" : "Use administrator key"}
          </button>
        </details>
        <p className="mt-6 text-xs leading-5 text-zinc-400">
          Product demonstrations use the isolated website sandbox. This installed workspace never substitutes sample records for service data.
        </p>
      </div>
    </main>
  );
}
