"use client";
import { useCallback, useEffect, useState } from "react";

interface Endpoint { id: string; provider: string; url: string; createdAt: string; lastReceivedAt: string | null }
const LABEL: Record<string, string> = { pagerduty: "PagerDuty", opsgenie: "Opsgenie" };

/** Paste the signing secret the incident tool shows after its webhook is added. */
function SecretField({ id, provider }: { id: string; provider: string }) {
  const [value, setValue] = useState("");
  const [note, setNote] = useState("");
  async function save() {
    const res = await fetch("/api/control/incident-webhooks", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id, secret: value }) }).catch(() => null);
    setNote(res?.ok ? "Secret saved." : "The secret could not be saved (at least 16 characters).");
    if (res?.ok) setValue("");
  }
  return (
    <div className="flex w-full flex-wrap items-center gap-2">
      <input type="password" autoComplete="off" aria-label={`Signing secret from ${LABEL[provider] ?? provider}`} placeholder={`Paste the signing secret ${LABEL[provider] ?? provider} shows`} value={value} onChange={(e) => setValue(e.target.value)} className="min-w-48 flex-1 rounded-md border border-white/10 bg-black/30 px-2 py-1 text-xs text-zinc-100" />
      <button type="button" disabled={value.trim().length < 16} onClick={() => void save()} className="rounded-md border border-white/10 px-2 py-1 text-xs text-zinc-200 disabled:opacity-50">Save secret</button>
      {note && <span aria-live="polite" className="text-zinc-300">{note}</span>}
    </div>
  );
}

/** Connect PagerDuty or Opsgenie to this workspace so a P1 incident can freeze production. */
export function IncidentWebhookConnect({ onChanged }: { onChanged?: () => void }) {
  const [endpoints, setEndpoints] = useState<Endpoint[] | null>(null);
  const [provider, setProvider] = useState("pagerduty");
  const [secret, setSecret] = useState("");
  const [created, setCreated] = useState<{ url: string; secret: string | null; provider: string } | null>(null);
  const [error, setError] = useState("");
  const load = useCallback(async () => {
    try { const res = await fetch("/api/control/incident-webhooks", { cache: "no-store" }); const body = await res.json(); if (res.ok && body?.ok && Array.isArray(body.data?.endpoints)) setEndpoints(body.data.endpoints); } catch { /* hidden */ }
  }, []);
  useEffect(() => { void load(); }, [load]);
  if (endpoints === null) return null;

  async function connect(e: React.FormEvent) {
    e.preventDefault(); setError("");
    const res = await fetch("/api/control/incident-webhooks", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ provider, ...(secret.trim() ? { secret: secret.trim() } : {}) }) }).catch(() => null);
    const body = res ? await res.json().catch(() => null) : null;
    if (!res?.ok || !body?.ok) { setError(body?.error === "secret_invalid" ? "Paste the full signing secret (at least 16 characters)." : "The connection could not be created. Try again."); return; }
    setCreated({ url: body.data.url, secret: body.data.secret, provider: body.data.provider }); setSecret(""); await load(); onChanged?.();
  }
  async function remove(id: string) {
    await fetch(`/api/control/incident-webhooks?id=${encodeURIComponent(id)}`, { method: "DELETE" }).catch(() => null);
    await load(); onChanged?.();
  }

  const input = "rounded-md border border-white/10 bg-black/30 px-2 py-1 text-xs text-zinc-100";
  return (
    <div className="mt-3 space-y-3 text-xs text-zinc-400">
      {endpoints.map((e) => (
        <div key={e.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-white/8 p-2">
          <span className="text-zinc-200">{LABEL[e.provider] ?? e.provider} · {e.lastReceivedAt ? `last delivery ${new Date(e.lastReceivedAt).toLocaleString()}` : "no delivery yet"}</span>
          <span className="flex items-center gap-3"><span className="break-all font-mono text-[11px] text-zinc-400 select-all">{e.url}</span><button type="button" onClick={() => void remove(e.id)} className="text-rose-300 underline underline-offset-2">Disconnect</button></span>
          <SecretField id={e.id} provider={e.provider} />
        </div>
      ))}
      {created && (
        <div role="status" className="rounded-lg border border-amber-400/30 bg-amber-400/5 p-3 text-zinc-200">
          <p>In {LABEL[created.provider]}, add a webhook to this URL:</p>
          <p className="mt-1 break-all font-mono text-zinc-100 select-all">{created.url}</p>
          {created.secret ? <><p className="mt-2">Signing secret (shown once). Configure your tool to sign each delivery with HMAC-SHA256 using it:</p><p className="mt-1 break-all font-mono text-zinc-100 select-all">{created.secret}</p></> : <p className="mt-2">V19 will verify deliveries with the signing secret you pasted.</p>}
        </div>
      )}
      <form onSubmit={connect} className="flex flex-wrap items-end gap-2">
        <label className="flex flex-col gap-1">Incident tool<select value={provider} onChange={(e) => setProvider(e.target.value)} className={input}><option value="pagerduty">PagerDuty</option><option value="opsgenie">Opsgenie</option></select></label>
        <label className="flex min-w-48 flex-1 flex-col gap-1">Signing secret from {LABEL[provider]} (optional)<input type="password" autoComplete="off" value={secret} onChange={(e) => setSecret(e.target.value)} placeholder={provider === "pagerduty" ? "Leave empty, add the URL in PagerDuty, then paste its secret" : "Leave empty and V19 creates one"} className={input} /></label>
        <button type="submit" className="rounded-md border border-white/10 bg-white/5 px-3 py-1 text-xs text-zinc-200 hover:bg-white/10">Connect</button>
      </form>
      {error && <p role="alert" className="text-amber-300">{error}</p>}
    </div>
  );
}
