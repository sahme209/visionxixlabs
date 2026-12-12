"use client";
import { ALLOWED_IPS_HELP, ALLOWED_IPS_LABEL, ALLOWED_IPS_PLACEHOLDER, ROTATE_HELP, ROTATION_OVERLAP_CHOICES, apiKeyErrorText, keyHealthText, rotateErrorText } from "@/lib/security/apiKeyCopy";
import { keyHealth } from "@/lib/security/apiKeyRotation";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { API_KEY_SCOPE_GROUPS, API_KEY_SCOPE_LABELS, API_KEY_SCOPE_PRESETS } from "@/lib/security/apiKeyScopeLabels";
import { KeyLifelines } from "@/components/cockpit/KeyLifelines";
import type { KlNeed } from "@/lib/security/keyLifelines";
import { scopeUseLine, type KeyScopeUse } from "@/lib/security/keyScopeUse";
import { ApiKeyPolicy, type ApiKeyPolicyView } from "@/components/cockpit/ApiKeyPolicy";
import { policyDefaultDays, policyExpiryChoices, policyMaxDays } from "@/lib/security/apiKeyWorkspacePolicy";

const SCOPE_LABEL = new Map<string, string>(API_KEY_SCOPE_LABELS.map((s) => [s.id, s.label]));

/** A release agent ships through the same gates as a person, as its owner, with no pairing click. */
const RELEASE_AGENT = { name: "release-agent", scopes: ["deploy:request", "deploy:annotate", "deploy:slots", "deploy:lanes"], days: 90 };
type Key = { id: string; name: string; prefix: string; env: string; scopes: string[]; createdBy: string; lastUsedAt: string | null; expiresAt: string | null; revokedAt: string | null; rotatedAt?: string | null; createdAt: string; allowedCidrs?: string[]; scopeUse?: KeyScopeUse | null; sources?: KeySourcesView | null };
/** Where the key was called from (30 days), computed on the server (lib/security/keySources.ts). */
type KeySourcesView = { days: number; line: string | null; suggestion: string[] | null; restricted: boolean };
const date = (s: string | null | undefined) => (s ? new Date(s) : null);

/** This workspace's API keys: one list with the keys that need someone first, New key opening the form under the header, and every one-time secret shown where the click was. */
export function ApiKeysManager() {
  const [keys, setKeys] = useState<Key[] | null>(null);
  const [name, setName] = useState(""); const [scopes, setScopes] = useState<string[]>(["governance:read", "governance:request"]); const [days, setDays] = useState(30); const [allowedIps, setAllowedIps] = useState("");
  const [busy, setBusy] = useState(false); const [error, setError] = useState<string | null>(null); const [secret, setSecret] = useState<{ name: string; plaintext: string } | null>(null);
  const [creating, setCreating] = useState(false); const [fresh, setFresh] = useState<string | null>(null);
  const [revoking, setRevoking] = useState<string | null>(null); const [revokeError, setRevokeError] = useState<{ id: string; text: string } | null>(null);
  const [rotating, setRotating] = useState<string | null>(null); const [overlap, setOverlap] = useState<number>(24); const [narrow, setNarrow] = useState(false);
  const [locking, setLocking] = useState<{ id: string; cidrs: string[]; blocked?: string[] | null } | null>(null); const [lockError, setLockError] = useState<string | null>(null);
  const [rotated, setRotated] = useState<{ fromId: string; name: string; plaintext: string; oldEndsAt: string } | null>(null); const [rotateError, setRotateError] = useState<string | null>(null);
  const [policy, setPolicy] = useState<ApiKeyPolicyView | null | "unavailable">(null);
  const [owners, setOwners] = useState<{ id: string; name: string; role: string }[]>([]); const [ownerId, setOwnerId] = useState("");
  const load = useCallback(async () => {
    const [r, p, sa] = await Promise.all([
      fetch("/api/control/api-keys").then((x) => x.json()).catch(() => null),
      fetch("/api/control/api-keys/policy").then((x) => x.json()).catch(() => null),
      fetch("/api/control/service-accounts").then((x) => x.json()).catch(() => null),
    ]);
    setOwners(Array.isArray(sa?.serviceAccounts) ? sa.serviceAccounts : []);
    setKeys(r?.ok ? r.apiKeys : []);
    setPolicy(p?.ok ? { policy: p.policy, sentence: p.sentence, outsideLine: p.outsideLine ?? null, outside: p.outside ?? null } : "unavailable");
  }, []);
  // The form offers only lifetimes the workspace's own key policy allows.
  const keyPolicy = policy && policy !== "unavailable" ? policy.policy : null;
  const dayChoices = keyPolicy ? policyExpiryChoices(keyPolicy) : [7, 30, 60, 90];
  useEffect(() => { if (keyPolicy && days > policyMaxDays(keyPolicy)) setDays(policyDefaultDays(keyPolicy)); }, [keyPolicy, days]);
  useEffect(() => { void load(); }, [load]);

  async function create() {
    setBusy(true); setError(null); setSecret(null);
    const r = await fetch("/api/control/api-keys", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name, scopes, expiresInDays: days, allowedIps, ...(ownerId ? { serviceAccountId: ownerId } : {}) }) }).then((x) => x.json()).catch(() => null);
    if (r?.ok) { setSecret({ name: name.trim(), plaintext: r.apiKey.plaintext }); setFresh(r.apiKey.id ?? null); setCreating(false); setName(""); setAllowedIps(""); await load(); } else setError(apiKeyErrorText(r?.error, r?.entry));
    setBusy(false);
  }
  /** Revokes one key; a refusal or a network failure is said on that key's row, with Try again. */
  async function revoke(k: Key) {
    setBusy(true); setRevoking(k.id); setRevokeError(null);
    const r = await fetch(`/api/control/api-keys/${encodeURIComponent(k.id)}`, { method: "DELETE" }).then((x) => x.json()).catch(() => null);
    if (!r?.ok && r?.error !== "not_found") setRevokeError({ id: k.id, text: `${k.name} wasn't revoked, so it still works.` });
    await load(); setRevoking(null); setBusy(false);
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
    if (r?.ok) { setRotated({ fromId: k.id, name: k.name, plaintext: r.apiKey.plaintext, oldEndsAt: r.oldKeyEndsAt }); setFresh(r.apiKey.id ?? null); setRotating(null); setNarrow(false); await load(); } else setRotateError(rotateErrorText(r?.error));
    setBusy(false);
  }
  const now = Date.now();
  const stateOf = (k: Key) => (k.revokedAt ? "revoked" : k.expiresAt && new Date(k.expiresAt).getTime() <= now ? "expired" : "active");
  /** Keys that still work first, newest first; keys that ended keep their place below so history stays readable. */
  const ordered = keys ? [...keys].sort((a, b) => Number(stateOf(a) !== "active") - Number(stateOf(b) !== "active")) : null;
  const activeCount = keys ? keys.filter((k) => stateOf(k) === "active").length : 0;
  const formOpen = creating || (keys !== null && keys.length === 0 && !secret);
  return (
    <>
    <section aria-label="Workspace API keys" className="cockpit-keys mt-6 rounded-xl border border-white/8 p-4">
      <header className="cockpit-keys-head">
        <h2 className="text-sm font-medium text-zinc-100">Keys {keys && keys.length > 0 && <span className="cockpit-keys-count">{activeCount} working</span>}</h2>
        {!formOpen && <button type="button" onClick={() => { setCreating(true); setSecret(null); setError(null); }} aria-expanded={false} className="cockpit-btn">New key</button>}
      </header>
      {secret && <OneTimeSecret key={secret.plaintext} label={<><strong>{secret.name}</strong> was created. Copy the key now. It will not be shown again.</>} plaintext={secret.plaintext} onDone={() => setSecret(null)} />}
      {formOpen && <form aria-label="Create an API key" className="cockpit-keys-form" onSubmit={(e) => { e.preventDefault(); void create(); }}>
        <div className="cockpit-keys-form-row">
          <div className="min-w-0 flex-1">
            <label htmlFor="key-name" className="block text-xs text-zinc-400">Name</label>
            <input id="key-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={80} placeholder="github-actions-deploy" autoFocus={creating} className="mt-1 w-full rounded-md border border-white/10 bg-black/30 px-3 py-2 text-sm" />
          </div>
          {owners.length > 0 && <div className="w-56">
            <label htmlFor="key-owner" className="block text-xs text-zinc-400">Belongs to</label>
            <select id="key-owner" value={ownerId} onChange={(e) => setOwnerId(e.target.value)} className="mt-1 w-full rounded-md border border-white/10 bg-black/30 px-3 py-2 text-sm"><option value="">You</option>{owners.map((o) => <option key={o.id} value={o.id}>{o.name} (service account)</option>)}</select>
          </div>}
          <div className="w-40">
            <label htmlFor="key-days" className="block text-xs text-zinc-400">Expires after</label>
            <select id="key-days" value={days} onChange={(e) => setDays(Number(e.target.value))} className="mt-1 w-full rounded-md border border-white/10 bg-black/30 px-3 py-2 text-sm">{dayChoices.map((d) => <option key={d} value={d}>{d} days</option>)}</select>
          </div>
        </div>
        <fieldset className="mt-4"><legend className="text-xs text-zinc-400">Permissions <span className="text-zinc-500">({scopes.length} ticked)</span></legend>
          <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-zinc-500">Start from
            {API_KEY_SCOPE_PRESETS.map((preset) => <button key={preset.label} type="button" className="cockpit-keys-preset" onClick={() => setScopes([...preset.scopes])}>{preset.label}</button>)}
            <button type="button" onClick={() => { setName(RELEASE_AGENT.name); setScopes([...RELEASE_AGENT.scopes]); setDays(keyPolicy ? Math.min(RELEASE_AGENT.days, policyMaxDays(keyPolicy)) : RELEASE_AGENT.days); }} className="cockpit-keys-preset">Release agent preset</button>
          </div>
          <p className="mt-2 text-xs text-zinc-500">The release agent preset is for releasing without the desktop app: it deploys as you through every gate (merged pull request, tests, signed build, promotion order, approvals), and you can never approve its deployments yourself. Revoke it here at any time.</p>
          <div className="cockpit-keys-scopes">
            {API_KEY_SCOPE_GROUPS.map((group) => <div key={group.title}><p className="text-xs font-medium text-zinc-300">{group.title}</p>
              {group.scopes.map((id) => <label key={id} className="mt-2 flex items-start gap-2 text-sm text-zinc-300"><input type="checkbox" checked={scopes.includes(id)} onChange={(e) => setScopes((p) => (e.target.checked ? [...p, id] : p.filter((x) => x !== id)))} className="mt-1" /><span>{SCOPE_LABEL.get(id) ?? id} <span className="font-mono text-xs text-zinc-500">{id}</span></span></label>)}
            </div>)}
          </div>
        </fieldset>
        <label htmlFor="key-ips" className="mt-4 block text-xs text-zinc-400">{ALLOWED_IPS_LABEL}</label>
        <input id="key-ips" value={allowedIps} onChange={(e) => setAllowedIps(e.target.value)} maxLength={1200} placeholder={ALLOWED_IPS_PLACEHOLDER} aria-describedby="key-ips-help" spellCheck={false} className="mt-1 w-full rounded-md border border-white/10 bg-black/30 px-3 py-2 font-mono text-sm" />
        <p id="key-ips-help" className="mt-1 text-xs text-zinc-500">{ALLOWED_IPS_HELP}</p>
        {keyPolicy?.requireCidrsLive && <p data-key-policy-ranges className="mt-1 text-xs text-zinc-300">This workspace&apos;s key policy needs allowed IP ranges on live keys.</p>}
        {error && <div role="alert" data-tone="red" className="cockpit-notice mt-3"><p>{error}</p></div>}
        <div className="mt-4 flex gap-2">
          <button type="submit" disabled={busy || !name.trim() || scopes.length === 0} className="cockpit-btn cockpit-btn-primary disabled:opacity-50">{busy ? "Creating…" : "Create key"}</button>
          {keys !== null && keys.length > 0 && <button type="button" disabled={busy} onClick={() => { setCreating(false); setError(null); }} className="cockpit-btn">Cancel</button>}
        </div>
      </form>}
      {keys && keys.length > 0 && <div className="mt-4"><KeyLifelines keys={keys.map((k) => ({ ...k, narrow: k.scopeUse?.suggestion ? { needed: k.scopeUse.suggestion, unused: k.scopeUse.unused, days: k.scopeUse.days } : null }))} onNeed={(need: KlNeed) => {
        const k = keys.find((x) => x.id === need.keyId);
        if (!k) return;
        if (need.kind === "swap") { document.getElementById(`key-${k.id}`)?.scrollIntoView({ behavior: "smooth", block: "center" }); return; }
        if (need.kind === "rotate" || need.kind === "narrow") { setRotating(k.id); setNarrow(need.kind === "narrow"); setRotateError(null); document.getElementById(`key-${k.id}`)?.scrollIntoView({ behavior: "smooth", block: "center" }); }
        else if (window.confirm(`Revoke the key "${k.name}"? Anything using it (CI, scripts, agents) stops working immediately. This can't be undone.`)) void revoke(k);
      }} /></div>}
      {ordered === null ? <p role="status" className="cockpit-loading mt-3">Loading…</p> : ordered.length === 0 ? null :
        <ul className="mt-3 divide-y divide-white/6">{ordered.map((k) => {
          const state = stateOf(k);
          const advice = state === "active" ? keyHealthText(keyHealth({ createdAt: new Date(k.createdAt), expiresAt: date(k.expiresAt), revokedAt: null, rotatedAt: date(k.rotatedAt), lastUsedAt: date(k.lastUsedAt) }, new Date(now))) : null;
          return <li key={k.id} id={`key-${k.id}`} data-fresh={fresh === k.id ? "" : undefined} data-state={state} className="cockpit-key-row text-sm">
            <div className="cockpit-key-row-main">
              <div className="min-w-0"><p className="text-zinc-100">{k.name} <span className="font-mono text-xs text-zinc-500">{k.prefix}…</span>{fresh === k.id && <span className="cockpit-key-new">new</span>}</p><p className="text-xs text-zinc-500">{k.scopes.join(", ")} · by {k.createdBy} · {state === "active" && k.expiresAt ? `expires ${k.expiresAt.slice(0, 10)}` : state}{k.lastUsedAt ? ` · last used ${k.lastUsedAt.slice(0, 10)}` : ""}{k.allowedCidrs?.length ? ` · only from ${k.allowedCidrs.join(", ")}` : ""}</p>{advice && <p data-key-advice className="mt-1 text-xs font-medium text-zinc-200">{advice}</p>}{state === "active" && k.scopeUse && scopeUseLine(k.scopeUse) && <p data-key-scope-use className="mt-1 text-xs text-zinc-400">{scopeUseLine(k.scopeUse)}{k.scopeUse.suggestion && !k.rotatedAt && <> <button type="button" disabled={busy} onClick={() => { setRotating(k.id); setNarrow(true); setRotateError(null); }} className="font-medium text-zinc-100 underline underline-offset-2">Rotate with only these</button></>}</p>}{state === "active" && k.sources?.line && <p data-key-sources className="mt-1 text-xs text-zinc-400">{k.sources.line}{k.sources.suggestion && <> <button type="button" disabled={busy} onClick={() => { setLocking({ id: k.id, cidrs: k.sources!.suggestion! }); setLockError(null); }} className="font-medium text-zinc-100 underline underline-offset-2">Only allow these addresses</button></>}</p>}{state === "active" && k.allowedCidrs?.length ? <p className="mt-1 text-xs"><button type="button" disabled={busy} onClick={() => { if (window.confirm(`Let "${k.name}" be used from any address again? Anyone holding the key could use it from anywhere.`)) void setAllowList(k, [], false); }} className="text-zinc-400 underline underline-offset-2">Allow from any address</button></p> : null}</div>
              {state === "active" && <div className="cockpit-key-row-actions">
                {!k.rotatedAt && <button type="button" disabled={busy} onClick={() => { setRotating(rotating === k.id ? null : k.id); setNarrow(false); setRotateError(null); }} aria-expanded={rotating === k.id} className="cockpit-btn cockpit-btn-sm">Rotate</button>}
                <button type="button" disabled={busy} onClick={() => { if (window.confirm(`Revoke the key "${k.name}"? Anything using it (CI, scripts, agents) stops working immediately. This can't be undone.`)) void revoke(k); }} className="cockpit-btn cockpit-btn-sm">{revoking === k.id ? "Revoking…" : "Revoke"}</button>
              </div>}
            </div>
            {revokeError?.id === k.id && <div role="alert" data-tone="red" className="cockpit-notice mt-3"><p>{revokeError.text}</p><button type="button" disabled={busy} onClick={() => void revoke(k)} className="cockpit-btn cockpit-btn-sm">Try again</button></div>}
            {rotated?.fromId === k.id && <OneTimeSecret key={rotated.plaintext} label={<><strong>{rotated.name}</strong> was rotated. Copy the new key now; it will not be shown again. The old key {new Date(rotated.oldEndsAt).getTime() <= Date.now() + 60_000 ? "has stopped working" : `works until ${new Date(rotated.oldEndsAt).toLocaleString()}`}.</>} plaintext={rotated.plaintext} onDone={() => setRotated(null)} />}
            {locking?.id === k.id && <div data-key-lock className="mt-3 rounded-md border border-white/10 p-3">
              {locking.blocked === undefined
                ? <p className="text-xs text-zinc-300">Allow <strong>{k.name}</strong> only from <span className="font-mono">{locking.cidrs.join(", ")}</span>? A call from any other address is refused. A job that runs from somewhere else, or less often than every {k.sources?.days ?? 30} days, would stop working; you can allow any address again here.</p>
                : <p role="alert" className="text-xs text-zinc-200">{locking.blocked === null ? "V19 can't read where this key was called from right now, so it can't check that nobody recent is shut out." : <>That would shut out <span className="font-mono">{locking.blocked.join(", ")}</span>, which used this key in the last 7 days.</>} Save anyway only if you're sure.</p>}
              <div className="mt-3 flex gap-2"><button type="button" disabled={busy} onClick={() => void setAllowList(k, locking.cidrs, locking.blocked !== undefined)} className="cockpit-btn cockpit-btn-primary cockpit-btn-sm">{locking.blocked === undefined ? "Only allow these" : "Save anyway"}</button><button type="button" disabled={busy} onClick={() => setLocking(null)} className="cockpit-btn cockpit-btn-sm">Cancel</button></div>
              {lockError && <div role="alert" data-tone="red" className="cockpit-notice mt-2"><p>{lockError}</p></div>}
            </div>}
            {rotating === k.id && <div className="mt-3 rounded-md border border-white/10 p-3">
              <p className="text-xs text-zinc-400">{ROTATE_HELP}</p>
              <label htmlFor={`overlap-${k.id}`} className="mt-3 block text-xs text-zinc-400">When the old key stops</label>
              <select id={`overlap-${k.id}`} value={overlap} onChange={(e) => setOverlap(Number(e.target.value))} className="mt-1 w-full max-w-xs rounded-md border border-white/10 bg-black/30 px-3 py-2 text-sm">{ROTATION_OVERLAP_CHOICES.map((c) => <option key={c.hours} value={c.hours}>{c.label}</option>)}</select>
              {k.scopeUse?.suggestion && <label className="mt-3 flex items-start gap-2 text-xs text-zinc-300"><input type="checkbox" checked={narrow} onChange={(e) => setNarrow(e.target.checked)} className="mt-0.5" /><span>Give the new key only what its calls needed in the last {k.scopeUse.days} days: <span className="font-mono">{k.scopeUse.suggestion.join(", ")}</span>. A job that runs less often than that would lose access; keep an overlap so you can switch back.</span></label>}
              <div className="mt-3 flex gap-2"><button type="button" disabled={busy} onClick={() => void rotate(k)} className="cockpit-btn cockpit-btn-primary cockpit-btn-sm">{busy ? "Rotating…" : "Rotate now"}</button><button type="button" disabled={busy} onClick={() => { setRotating(null); setNarrow(false); }} className="cockpit-btn cockpit-btn-sm">Cancel</button></div>
              {rotateError && <div role="alert" data-tone="red" className="cockpit-notice mt-2"><p>{rotateError}</p></div>}
            </div>}
          </li>;
        })}</ul>}
      {lockError && !locking && <div role="alert" data-tone="red" className="cockpit-notice mt-2"><p>{lockError}</p></div>}
    </section>
    <ApiKeyPolicy view={policy} onSaved={(v) => setPolicy(v)} />
    </>
  );
}

/** A secret shown once, where the person's eye already is: Copy is focused, and the panel stays until they say it's stored. */
function OneTimeSecret({ label, plaintext, onDone }: { label: ReactNode; plaintext: string; onDone: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  const copyButton = useRef<HTMLButtonElement>(null);
  const [copied, setCopied] = useState<"yes" | "no" | null>(null);
  useEffect(() => { box.current?.scrollIntoView?.({ behavior: "smooth", block: "nearest" }); copyButton.current?.focus({ preventScroll: true }); }, []);
  async function copy() {
    try { await navigator.clipboard.writeText(plaintext); setCopied("yes"); } catch { setCopied("no"); }
  }
  return <div ref={box} role="status" data-key-secret className="cockpit-key-secret">
    <p className="text-xs text-zinc-200">{label}</p>
    <code className="mt-2 block break-all rounded-md bg-black/40 px-3 py-2 font-mono text-xs text-zinc-100">{plaintext}</code>
    <div className="mt-3 flex flex-wrap items-center gap-2">
      <button ref={copyButton} type="button" onClick={() => void copy()} className="cockpit-btn cockpit-btn-primary cockpit-btn-sm">{copied === "yes" ? "Copied" : "Copy key"}</button>
      <button type="button" onClick={onDone} className="cockpit-btn cockpit-btn-sm">I&apos;ve stored it</button>
      {copied === "no" && <span className="text-xs text-zinc-400">Your browser blocked copying. Select the key and copy it by hand.</span>}
    </div>
  </div>;
}
