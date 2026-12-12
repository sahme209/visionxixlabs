"use client";
import { ALLOWED_IPS_HELP, ALLOWED_IPS_LABEL, ALLOWED_IPS_PLACEHOLDER, ROTATE_HELP, ROTATION_OVERLAP_CHOICES, apiKeyErrorText, keyHealthText, rotateErrorText } from "@/lib/security/apiKeyCopy";
import { keyHealth } from "@/lib/security/apiKeyRotation";
import { useCallback, useEffect, useState } from "react";
import { API_KEY_SCOPE_LABELS } from "@/lib/security/apiKeyScopeLabels";
import { KeyLifelines } from "@/components/cockpit/KeyLifelines";
import type { KlNeed } from "@/lib/security/keyLifelines";
import { scopeUseLine, type KeyScopeUse } from "@/lib/security/keyScopeUse";

const SCOPES = API_KEY_SCOPE_LABELS;

/** A release agent ships through the same gates as a person, as its owner, with no pairing click. */
const RELEASE_AGENT = { name: "release-agent", scopes: ["deploy:request", "deploy:annotate", "deploy:slots"], days: 90 };
type Key = { id: string; name: string; prefix: string; env: string; scopes: string[]; createdBy: string; lastUsedAt: string | null; expiresAt: string | null; revokedAt: string | null; rotatedAt?: string | null; createdAt: string; allowedCidrs?: string[]; scopeUse?: KeyScopeUse | null; sources?: KeySourcesView | null };
/** Where the key was called from (30 days), computed on the server (lib/security/keySources.ts). */
type KeySourcesView = { days: number; line: string | null; suggestion: string[] | null; restricted: boolean };
const date = (s: string | null | undefined) => (s ? new Date(s) : null);

/** Create and revoke this workspace's API keys. The secret is shown exactly once. */
export function ApiKeysManager() {
  const [keys, setKeys] = useState<Key[] | null>(null);
  const [name, setName] = useState(""); const [scopes, setScopes] = useState<string[]>(["governance:read", "governance:request"]); const [days, setDays] = useState(30); const [allowedIps, setAllowedIps] = useState("");
  const [busy, setBusy] = useState(false); const [error, setError] = useState<string | null>(null); const [secret, setSecret] = useState<string | null>(null);
  const [rotating, setRotating] = useState<string | null>(null); const [overlap, setOverlap] = useState<number>(24); const [narrow, setNarrow] = useState(false);
  const [locking, setLocking] = useState<{ id: string; cidrs: string[]; blocked?: string[] | null } | null>(null); const [lockError, setLockError] = useState<string | null>(null);
  const [rotated, setRotated] = useState<{ name: string; plaintext: string; oldEndsAt: string } | null>(null); const [rotateError, setRotateError] = useState<string | null>(null);
  const load = useCallback(async () => {
    const r = await fetch("/api/control/api-keys").then((x) => x.json()).catch(() => null);
    setKeys(r?.ok ? r.apiKeys : []);
  }, []);
  useEffect(() => { void load(); }, [load]);

  async function create() {
    setBusy(true); setError(null); setSecret(null);
    const r = await fetch("/api/control/api-keys", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name, scopes, expiresInDays: days, allowedIps }) }).then((x) => x.json()).catch(() => null);
    if (r?.ok) { setSecret(r.apiKey.plaintext); setName(""); setAllowedIps(""); await load(); } else setError(apiKeyErrorText(r?.error, r?.entry));
    setBusy(false);
  }
  async function revoke(id: string) {
    setBusy(true);
    await fetch(`/api/control/api-keys/${encodeURIComponent(id)}`, { method: "DELETE" }).catch(() => null);
    await load(); setBusy(false);
  }
  /** Sets the addresses a key may be used from (empty = any). The server refuses a list that shuts out a recent caller unless confirmed. */
  async function setAllowList(k: Key, cidrs: string[], confirm: boolean) {
    setBusy(true); setLockError(null);
    const r = await fetch(`/api/control/api-keys/${encodeURIComponent(k.id)}`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ allowedIps: cidrs, ...(confirm ? { confirm: true } : {}) }) }).then((x) => x.json()).catch(() => null);
    setBusy(false);
    if (r?.ok) { setLocking(null); await load(); return; }
    if (r?.error === "would_block_recent_caller") { setLocking({ id: k.id, cidrs, blocked: r.blocked ?? null }); return; }
    setLockError(r?.error === "changed_meanwhile" ? "Someone changed this key's addresses meanwhile. Look again and retry." : r?.error === "allowed_ips_invalid" ? "One of those addresses isn't valid." : "That didn't save. Try again.");
  }

  async function rotate(k: Key) {
    setBusy(true); setRotateError(null); setRotated(null);
    const r = await fetch(`/api/control/api-keys/${encodeURIComponent(k.id)}/rotate`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ overlapHours: overlap, ...(narrow && k.scopeUse?.suggestion ? { scopes: k.scopeUse.suggestion } : {}) }) }).then((x) => x.json()).catch(() => null);
    if (r?.ok) { setRotated({ name: k.name, plaintext: r.apiKey.plaintext, oldEndsAt: r.oldKeyEndsAt }); setRotating(null); setNarrow(false); await load(); } else setRotateError(rotateErrorText(r?.error));
    setBusy(false);
  }
  const now = Date.now();
  return (
    <div className="mt-6 grid gap-6 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
      <section aria-label="Create an API key" className="rounded-xl border border-white/8 p-4">
        <h2 className="text-sm font-medium text-zinc-100">Create a key</h2>
        <button type="button" onClick={() => { setName(RELEASE_AGENT.name); setScopes([...RELEASE_AGENT.scopes]); setDays(RELEASE_AGENT.days); }} className="cockpit-btn mt-3">Release agent preset</button>
        <p className="mt-1 text-xs text-zinc-500">For releasing without the desktop app: deploys as you through every gate (merged pull request, tests, signed build, promotion order, approvals), and you can never approve its deployments yourself. Revoke it here at any time.</p>
        <label htmlFor="key-name" className="mt-4 block text-xs text-zinc-400">Name</label>
        <input id="key-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={80} placeholder="cursor-ci" className="mt-1 w-full rounded-md border border-white/10 bg-black/30 px-3 py-2 text-sm" />
        <fieldset className="mt-4"><legend className="text-xs text-zinc-400">Permissions</legend>
          {SCOPES.map((s) => <label key={s.id} className="mt-2 flex items-start gap-2 text-sm text-zinc-300"><input type="checkbox" checked={scopes.includes(s.id)} onChange={(e) => setScopes((p) => (e.target.checked ? [...p, s.id] : p.filter((x) => x !== s.id)))} className="mt-1" /><span>{s.label} <span className="font-mono text-xs text-zinc-500">{s.id}</span></span></label>)}
        </fieldset>
        <label htmlFor="key-days" className="mt-4 block text-xs text-zinc-400">Expires after</label>
        <select id="key-days" value={days} onChange={(e) => setDays(Number(e.target.value))} className="mt-1 w-full rounded-md border border-white/10 bg-black/30 px-3 py-2 text-sm">{[7, 30, 60, 90].map((d) => <option key={d} value={d}>{d} days</option>)}</select>
        <label htmlFor="key-ips" className="mt-4 block text-xs text-zinc-400">{ALLOWED_IPS_LABEL}</label>
        <input id="key-ips" value={allowedIps} onChange={(e) => setAllowedIps(e.target.value)} maxLength={1200} placeholder={ALLOWED_IPS_PLACEHOLDER} aria-describedby="key-ips-help" spellCheck={false} className="mt-1 w-full rounded-md border border-white/10 bg-black/30 px-3 py-2 font-mono text-sm" />
        <p id="key-ips-help" className="mt-1 text-xs text-zinc-500">{ALLOWED_IPS_HELP}</p>
        <button type="button" disabled={busy || !name.trim() || scopes.length === 0} onClick={() => void create()} className="cockpit-btn cockpit-btn-primary mt-4 disabled:opacity-50">Create key</button>
        {error && <p role="alert" className="mt-3 text-sm text-rose-300">{error}</p>}
        {secret && <div role="status" className="mt-4 rounded-md border border-white/10 bg-white/4 p-3"><p className="text-xs text-zinc-200">Copy this key now. It will not be shown again.</p><code className="mt-2 block break-all font-mono text-xs text-zinc-100">{secret}</code></div>}
      </section>
      <section aria-label="Workspace API keys" className="rounded-xl border border-white/8 p-4">
        <h2 className="text-sm font-medium text-zinc-100">Keys</h2>
        {keys && keys.length > 0 && <div className="mt-3"><KeyLifelines keys={keys.map((k) => ({ ...k, narrow: k.scopeUse?.suggestion ? { needed: k.scopeUse.suggestion, unused: k.scopeUse.unused, days: k.scopeUse.days } : null }))} onNeed={(need: KlNeed) => {
          const k = keys.find((x) => x.id === need.keyId);
          if (!k) return;
          if (need.kind === "swap") { document.getElementById(`key-${k.id}`)?.scrollIntoView({ behavior: "smooth", block: "center" }); return; }
          if (need.kind === "rotate" || need.kind === "narrow") { setRotating(k.id); setNarrow(need.kind === "narrow"); setRotateError(null); document.getElementById(`key-${k.id}`)?.scrollIntoView({ behavior: "smooth", block: "center" }); }
          else if (window.confirm(`Revoke the key "${k.name}"? Anything using it (CI, scripts, agents) stops working immediately. This can't be undone.`)) void revoke(k.id);
        }} /></div>}
        {keys === null ? <p role="status" className="cockpit-loading mt-3">Loading…</p> : keys.length === 0 ? <p className="cockpit-empty-line mt-3">No keys yet.</p> :
          <ul className="mt-3 divide-y divide-white/6">{keys.map((k) => {
            const state = k.revokedAt ? "revoked" : k.expiresAt && new Date(k.expiresAt).getTime() <= now ? "expired" : "active";
            const advice = state === "active" ? keyHealthText(keyHealth({ createdAt: new Date(k.createdAt), expiresAt: date(k.expiresAt), revokedAt: null, rotatedAt: date(k.rotatedAt), lastUsedAt: date(k.lastUsedAt) }, new Date(now))) : null;
            return <li key={k.id} id={`key-${k.id}`} className="py-3 text-sm">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div><p className="text-zinc-100">{k.name} <span className="font-mono text-xs text-zinc-500">{k.prefix}…</span></p><p className="text-xs text-zinc-500">{k.scopes.join(", ")} · by {k.createdBy} · {state === "active" && k.expiresAt ? `expires ${k.expiresAt.slice(0, 10)}` : state}{k.lastUsedAt ? ` · last used ${k.lastUsedAt.slice(0, 10)}` : ""}{k.allowedCidrs?.length ? ` · only from ${k.allowedCidrs.join(", ")}` : ""}</p>{advice && <p data-key-advice className="mt-1 text-xs font-medium text-zinc-200">{advice}</p>}{state === "active" && k.scopeUse && scopeUseLine(k.scopeUse) && <p data-key-scope-use className="mt-1 text-xs text-zinc-400">{scopeUseLine(k.scopeUse)}{k.scopeUse.suggestion && !k.rotatedAt && <> <button type="button" disabled={busy} onClick={() => { setRotating(k.id); setNarrow(true); setRotateError(null); }} className="font-medium text-zinc-100 underline underline-offset-2">Rotate with only these</button></>}</p>}{state === "active" && k.sources?.line && <p data-key-sources className="mt-1 text-xs text-zinc-400">{k.sources.line}{k.sources.suggestion && <> <button type="button" disabled={busy} onClick={() => { setLocking({ id: k.id, cidrs: k.sources!.suggestion! }); setLockError(null); }} className="font-medium text-zinc-100 underline underline-offset-2">Only allow these addresses</button></>}</p>}{state === "active" && k.allowedCidrs?.length ? <p className="mt-1 text-xs"><button type="button" disabled={busy} onClick={() => { if (window.confirm(`Let "${k.name}" be used from any address again? Anyone holding the key could use it from anywhere.`)) void setAllowList(k, [], false); }} className="text-zinc-400 underline underline-offset-2">Allow from any address</button></p> : null}</div>
                {state === "active" && <div className="flex gap-2">
                  {!k.rotatedAt && <button type="button" disabled={busy} onClick={() => { setRotating(rotating === k.id ? null : k.id); setNarrow(false); setRotateError(null); }} aria-expanded={rotating === k.id} className="cockpit-btn cockpit-btn-sm">Rotate</button>}
                  <button type="button" disabled={busy} onClick={() => { if (window.confirm(`Revoke the key "${k.name}"? Anything using it (CI, scripts, agents) stops working immediately. This can't be undone.`)) void revoke(k.id); }} className="cockpit-btn cockpit-btn-sm">Revoke</button>
                </div>}
              </div>
              {locking?.id === k.id && <div data-key-lock className="mt-3 rounded-md border border-white/10 p-3">
                {locking.blocked === undefined
                  ? <p className="text-xs text-zinc-300">Allow <strong>{k.name}</strong> only from <span className="font-mono">{locking.cidrs.join(", ")}</span>? A call from any other address is refused. A job that runs from somewhere else, or less often than every {k.sources?.days ?? 30} days, would stop working; you can allow any address again here.</p>
                  : <p role="alert" className="text-xs text-zinc-200">{locking.blocked === null ? "V19 can't read where this key was called from right now, so it can't check that nobody recent is shut out." : <>That would shut out <span className="font-mono">{locking.blocked.join(", ")}</span>, which used this key in the last 7 days.</>} Save anyway only if you're sure.</p>}
                <div className="mt-3 flex gap-2"><button type="button" disabled={busy} onClick={() => void setAllowList(k, locking.cidrs, locking.blocked !== undefined)} className="cockpit-btn cockpit-btn-primary cockpit-btn-sm">{locking.blocked === undefined ? "Only allow these" : "Save anyway"}</button><button type="button" disabled={busy} onClick={() => setLocking(null)} className="cockpit-btn cockpit-btn-sm">Cancel</button></div>
                {lockError && <p role="alert" className="mt-2 text-sm text-rose-300">{lockError}</p>}
              </div>}
              {rotating === k.id && <div className="mt-3 rounded-md border border-white/10 p-3">
                <p className="text-xs text-zinc-400">{ROTATE_HELP}</p>
                <label htmlFor={`overlap-${k.id}`} className="mt-3 block text-xs text-zinc-400">When the old key stops</label>
                <select id={`overlap-${k.id}`} value={overlap} onChange={(e) => setOverlap(Number(e.target.value))} className="mt-1 w-full rounded-md border border-white/10 bg-black/30 px-3 py-2 text-sm">{ROTATION_OVERLAP_CHOICES.map((c) => <option key={c.hours} value={c.hours}>{c.label}</option>)}</select>
                {k.scopeUse?.suggestion && <label className="mt-3 flex items-start gap-2 text-xs text-zinc-300"><input type="checkbox" checked={narrow} onChange={(e) => setNarrow(e.target.checked)} className="mt-0.5" /><span>Give the new key only what its calls needed in the last {k.scopeUse.days} days: <span className="font-mono">{k.scopeUse.suggestion.join(", ")}</span>. A job that runs less often than that would lose access; keep an overlap so you can switch back.</span></label>}
                <div className="mt-3 flex gap-2"><button type="button" disabled={busy} onClick={() => void rotate(k)} className="cockpit-btn cockpit-btn-primary cockpit-btn-sm">Rotate now</button><button type="button" disabled={busy} onClick={() => { setRotating(null); setNarrow(false); }} className="cockpit-btn cockpit-btn-sm">Cancel</button></div>
                {rotateError && <p role="alert" className="mt-2 text-sm text-rose-300">{rotateError}</p>}
              </div>}
            </li>;
          })}</ul>}
        {lockError && !locking && <p role="alert" className="mt-2 text-sm text-rose-300">{lockError}</p>}
        {rotated && <div role="status" className="mt-4 rounded-md border border-white/10 bg-white/4 p-3"><p className="text-xs text-zinc-200"><strong>{rotated.name}</strong> was rotated. Copy the new key now; it will not be shown again. The old key {new Date(rotated.oldEndsAt).getTime() <= Date.now() + 60_000 ? "has stopped working" : `works until ${new Date(rotated.oldEndsAt).toLocaleString()}`}.</p><code className="mt-2 block break-all font-mono text-xs text-zinc-100">{rotated.plaintext}</code><button type="button" onClick={() => setRotated(null)} className="cockpit-btn cockpit-btn-sm mt-2">I&apos;ve stored it</button></div>}
      </section>
    </div>
  );
}
