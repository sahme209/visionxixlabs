"use client";

import { useEffect, useRef, useState } from "react";

type Provider = "anthropic" | "openai";
interface KeyView { provider: Provider; lastFour: string; updatedAt: string }
interface Usage { steps30d: number; providerListCents30d: number; v19FeeCents30d: number }
export type KeyHealth =
  | ({ status: "rejected"; kind: "auth" | "rate_limited"; at: string } & Usage)
  | ({ status: "working"; lastUsedAt: string } & Usage)
  | ({ status: "not_used_yet" } & Usage);

const LABEL: Record<Provider, string> = { anthropic: "Anthropic", openai: "OpenAI" };
const PLACEHOLDER: Record<Provider, string> = { anthropic: "sk-ant-…", openai: "sk-…" };
const ERRORS: Record<string, string> = {
  workspace_owner_required: "Only a workspace owner or admin can manage provider keys.",
  key_format_invalid: "That doesn't look like a key for this provider. Check you copied the whole key.",
  provider_not_supported: "That provider isn't supported yet.",
  invalid_request_origin: "Reload the page and try again.",
  key_rejected_by_provider: "The provider turned this key down, so it wasn't saved. Check it's active and copied in full.",
};

export function timeAgo(iso: string, now: number = Date.now()): string {
  const s = Math.max(0, Math.round((now - Date.parse(iso)) / 1000));
  if (s < 60) return "just now";
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} h ago`;
  const d = Math.round(h / 24);
  return d === 1 ? "yesterday" : `${d} days ago`;
}

const money = (cents: number) => (cents >= 100 || cents === 0 ? `$${(cents / 100).toFixed(2)}` : `${cents}¢`);

/** The key's health in plain words, worst news first. Null when there is nothing to say. */
export function healthLine(health: KeyHealth | null | undefined, now: number = Date.now(), provider: Provider = "anthropic"): { tone: "urgent" | "ok" | "quiet"; text: string; usage?: string } | null {
  if (health === undefined) return null;
  const name = LABEL[provider];
  if (health === null) return { tone: "quiet", text: "Key health can't be read right now. The key is still used." };
  const usage = health.steps30d > 0
    ? `${health.steps30d} Agent ${health.steps30d === 1 ? "step" : "steps"} in 30 days · ${money(health.providerListCents30d)} billed by ${name} · ${money(health.v19FeeCents30d)} V19 fee`
    : undefined;
  if (health.status === "rejected") {
    return health.kind === "auth"
      ? { tone: "urgent", text: `${name} rejected this key ${timeAgo(health.at, now)}. Agent steps stop until you replace it.`, usage }
      : { tone: "urgent", text: `${name} rate-limited this key ${timeAgo(health.at, now)}. Agent steps stop until the limit resets or you raise it with ${name}.`, usage };
  }
  if (health.status === "working") return { tone: "ok", text: `Working · last Agent step ${timeAgo(health.lastUsedAt, now)}`, usage };
  return { tone: "quiet", text: "Saved · no Agent step has used it yet", usage };
}

/** Bring your own key. The key is sent once, stored encrypted, and never shown again. */
export function ProviderKeysPanel() {
  const [keys, setKeys] = useState<KeyView[] | null>(null);
  const [health, setHealth] = useState<Partial<Record<Provider, KeyHealth | null>>>({});
  const inputs = useRef<Partial<Record<Provider, HTMLInputElement | null>>>({});
  const [feeRate, setFeeRate] = useState(0.1);
  const [unavailable, setUnavailable] = useState("");
  const [drafts, setDrafts] = useState<Record<Provider, string>>({ anthropic: "", openai: "" });
  const [busy, setBusy] = useState<Provider | null>(null);
  const [message, setMessage] = useState<{ kind: "ok" | "error"; text: string } | null>(null);

  async function load() {
    const res = await fetch("/api/account/provider-keys", { cache: "no-store" }).catch(() => null);
    const body = res ? await res.json().catch(() => null) : null;
    if (!body?.ok) { setUnavailable(ERRORS[body?.error] ?? "Provider keys are unavailable right now."); return; }
    setUnavailable(""); setKeys(body.data.keys); setHealth(body.data.health ?? {}); setFeeRate(body.data.feeRate);
  }
  useEffect(() => {
    void load();
    // Nothing stale: coming back to the tab re-reads the key's health.
    const onVisible = () => { if (document.visibilityState === "visible") void load(); };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, []);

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
    setMessage({ kind: "ok", text: body.data?.check === "accepted"
      ? `${LABEL[provider]} accepted the key and it's saved. Calls on ${LABEL[provider]} models now run on it.`
      : `${LABEL[provider]} key saved. V19 couldn't reach ${LABEL[provider]} to check it just now; the first call will.` });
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
        The first $50 of own-key usage each month has no fee; after that V19 charges {percent}% of the provider&apos;s list price from your prepaid balance. Your balance still needs to cover a call at the normal rate before it starts.
        If your provider rejects the key, the call runs on V19&apos;s keys and is billed at the normal credit rate.
        Agent steps on Anthropic and OpenAI models go straight to that provider on your key: only the fee is held, and a rejected key stops the step instead of using V19&apos;s keys.
        Each card shows whether those Agent steps work and what they cost; other calls on the key aren&apos;t counted there.
      </p>
      {unavailable && <p role="alert" className="mt-4 text-xs text-amber-300">{unavailable}</p>}
      {message && <p role={message.kind === "error" ? "alert" : "status"} className={`mt-4 text-xs ${message.kind === "error" ? "text-red-300" : "text-zinc-200"}`}>{message.text}</p>}
      {keys && (
        <div className="mt-4 grid gap-4 lg:grid-cols-2">
          {(["anthropic", "openai"] as const).map((provider) => {
            const saved = keys.find((k) => k.provider === provider);
            const inputId = `byok-${provider}`;
            const line = saved ? healthLine(health[provider], Date.now(), provider) : null;
            return (
              <div key={provider} className={`rounded-lg border p-4 ${line?.tone === "urgent" ? "border-red-400/40" : "border-white/8"}`}>
                {line?.tone === "urgent" && (
                  <div role="alert" className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-md bg-red-500/10 px-3 py-2">
                    <p className="text-xs text-red-200">{line.text}</p>
                    <button type="button" className="cockpit-btn" onClick={() => inputs.current[provider]?.focus()}>Replace key</button>
                  </div>
                )}
                <div className="flex items-center justify-between gap-3">
                  <h3 className="text-[13px] font-medium">{LABEL[provider]}</h3>
                  <span className="text-[12px] text-zinc-400">{saved ? `Key ending ${saved.lastFour}` : "Using V19 credits"}</span>
                </div>
                {line && line.tone !== "urgent" && (
                  <p className={`mt-2 flex items-center gap-2 text-xs ${line.tone === "ok" ? "text-zinc-200" : "text-zinc-400"}`}>
                    {line.tone === "ok" && <span aria-hidden className="inline-block h-1.5 w-1.5 rounded-full bg-emerald-400" />}
                    {line.text}
                  </p>
                )}
                {line?.usage && <p className="mt-1 text-[12px] text-zinc-400">{line.usage}</p>}
                <label htmlFor={inputId} className="mt-3 block text-xs text-zinc-400">{saved ? "Replace key" : "API key"}</label>
                <input id={inputId} ref={(el) => { inputs.current[provider] = el; }} type="password" autoComplete="off" spellCheck={false} value={drafts[provider]} placeholder={PLACEHOLDER[provider]}
                  onChange={(e) => setDrafts((d) => ({ ...d, [provider]: e.target.value }))}
                  className="mt-1 w-full rounded-md border border-white/10 bg-transparent px-3 py-2 text-xs text-zinc-100" />
                <div className="mt-3 flex flex-wrap gap-3">
                  <button type="button" disabled={busy !== null || !drafts[provider].trim()} onClick={() => void save(provider)}
                    className="cockpit-btn disabled:opacity-50">{busy === provider ? `Checking with ${LABEL[provider]}…` : "Save key"}</button>
                  {saved && <button type="button" disabled={busy !== null} onClick={() => void remove(provider)}
                    className="cockpit-btn cockpit-btn-quiet disabled:opacity-50">Remove key</button>}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
