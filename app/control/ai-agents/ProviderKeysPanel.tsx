"use client";

import { useEffect, useState } from "react";

type Provider = "anthropic" | "openai";
interface KeyView { provider: Provider; lastFour: string; updatedAt: string }

const LABEL: Record<Provider, string> = { anthropic: "Anthropic", openai: "OpenAI" };
const PLACEHOLDER: Record<Provider, string> = { anthropic: "sk-ant-…", openai: "sk-…" };
const ERRORS: Record<string, string> = {
  workspace_owner_required: "Only a workspace owner or admin can manage provider keys.",
  key_format_invalid: "That doesn't look like a key for this provider. Check you copied the whole key.",
  provider_not_supported: "That provider isn't supported yet.",
  invalid_request_origin: "Reload the page and try again.",
};

/** Bring your own key. The key is sent once, stored encrypted, and never shown again. */
export function ProviderKeysPanel() {
  const [keys, setKeys] = useState<KeyView[] | null>(null);
  const [feeRate, setFeeRate] = useState(0.1);
  const [unavailable, setUnavailable] = useState("");
  const [drafts, setDrafts] = useState<Record<Provider, string>>({ anthropic: "", openai: "" });
  const [busy, setBusy] = useState<Provider | null>(null);
  const [message, setMessage] = useState<{ kind: "ok" | "error"; text: string } | null>(null);

  async function load() {
    const res = await fetch("/api/account/provider-keys", { cache: "no-store" }).catch(() => null);
    const body = res ? await res.json().catch(() => null) : null;
    if (!body?.ok) { setUnavailable(ERRORS[body?.error] ?? "Provider keys are unavailable right now."); return; }
    setUnavailable(""); setKeys(body.data.keys); setFeeRate(body.data.feeRate);
  }
  useEffect(() => { void load(); }, []);

  async function save(provider: Provider) {
    setBusy(provider); setMessage(null);
    const res = await fetch("/api/account/provider-keys", {
      method: "PUT", headers: { "content-type": "application/json" },
      body: JSON.stringify({ provider, key: drafts[provider].trim() }),
    }).catch(() => null);
    const body = res ? await res.json().catch(() => null) : null;
    setBusy(null);
    if (!body?.ok) { setMessage({ kind: "error", text: ERRORS[body?.error] ?? "The key could not be saved. Try again." }); return; }
    setDrafts((d) => ({ ...d, [provider]: "" }));
    setMessage({ kind: "ok", text: `${LABEL[provider]} key saved. Calls on ${LABEL[provider]} models now run on your key.` });
    await load();
  }

  async function remove(provider: Provider) {
    setBusy(provider); setMessage(null);
    const res = await fetch(`/api/account/provider-keys?provider=${provider}`, { method: "DELETE" }).catch(() => null);
    const body = res ? await res.json().catch(() => null) : null;
    setBusy(null);
    if (!body?.ok) { setMessage({ kind: "error", text: ERRORS[body?.error] ?? "The key could not be removed. Try again." }); return; }
    setMessage({ kind: "ok", text: `${LABEL[provider]} key removed. Calls go back to V19 credits.` });
    await load();
  }

  const percent = Math.round(feeRate * 100);
  return (
    <section aria-labelledby="provider-keys-heading" className="mt-8 rounded-xl border border-white/8 p-4">
      <h2 id="provider-keys-heading" className="text-sm font-medium">Bring your own key</h2>
      <p className="mt-2 max-w-2xl text-xs leading-5 text-zinc-400">
        Use your company&apos;s own Anthropic or OpenAI contract. Calls on that provider&apos;s models run on your key and your provider bills you directly.
        V19 charges {percent}% of the provider&apos;s list price from your prepaid balance. Your balance still needs to cover a call at the normal rate before it starts.
        If your provider rejects the key, the call runs on V19&apos;s keys and is billed at the normal credit rate.
        With an Anthropic key, Agent steps go straight to Anthropic: only the fee is held, and a rejected key stops the step instead of using V19&apos;s keys.
      </p>
      {unavailable && <p role="alert" className="mt-4 text-xs text-amber-300">{unavailable}</p>}
      {message && <p role={message.kind === "error" ? "alert" : "status"} className={`mt-4 text-xs ${message.kind === "error" ? "text-red-300" : "text-zinc-200"}`}>{message.text}</p>}
      {keys && (
        <div className="mt-4 grid gap-4 lg:grid-cols-2">
          {(["anthropic", "openai"] as const).map((provider) => {
            const saved = keys.find((k) => k.provider === provider);
            const inputId = `byok-${provider}`;
            return (
              <div key={provider} className="rounded-lg border border-white/8 p-4">
                <div className="flex items-center justify-between gap-3">
                  <h3 className="text-[13px] font-medium">{LABEL[provider]}</h3>
                  <span className="text-[12px] text-zinc-400">{saved ? `Key ending ${saved.lastFour}` : "Using V19 credits"}</span>
                </div>
                <label htmlFor={inputId} className="mt-3 block text-xs text-zinc-400">{saved ? "Replace key" : "API key"}</label>
                <input id={inputId} type="password" autoComplete="off" spellCheck={false} value={drafts[provider]} placeholder={PLACEHOLDER[provider]}
                  onChange={(e) => setDrafts((d) => ({ ...d, [provider]: e.target.value }))}
                  className="mt-1 w-full rounded-md border border-white/10 bg-transparent px-3 py-2 text-xs text-zinc-100" />
                <div className="mt-3 flex flex-wrap gap-3">
                  <button type="button" disabled={busy !== null || !drafts[provider].trim()} onClick={() => void save(provider)}
                    className="cockpit-btn disabled:opacity-50">{busy === provider ? "Saving…" : "Save key"}</button>
                  {saved && <button type="button" disabled={busy !== null} onClick={() => void remove(provider)}
                    className="text-xs text-zinc-400 underline underline-offset-4 hover:text-zinc-100 disabled:opacity-50">Remove key</button>}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
