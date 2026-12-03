"use client";
import { useCallback, useEffect, useState } from "react";

const SCOPES = [
  { id: "governance:request", label: "Request approvals and report outcomes (agents, CI)" },
  { id: "governance:read", label: "Check policy and read approval status" },
  { id: "pipeline:read", label: "Read pipeline runs and environment variables" },
  { id: "release_gate:read", label: "Read the release gate" },
  { id: "webhook:read", label: "Read webhook endpoints" },
  { id: "checks:report", label: "Report deployment check results (CI)" },
  { id: "config:read", label: "Read configuration as code (environments and checks)" },
  { id: "change:record", label: "Record change ticket approvals (Jira or ServiceNow automation)" },
  { id: "freeze:start", label: "Start a deployment freeze (incident tools; only an owner or admin can end one)" },
  { id: "policy:propose", label: "Propose policy changes (Terraform; a different admin approves in Governance)" },
  { id: "scim:provision", label: "Provision users from your identity provider (SCIM: Entra ID, Okta)" },
  { id: "audit:read", label: "Read the audit log (Splunk, Microsoft Sentinel, Datadog and other SIEM tools)" },
  { id: "audit:streams", label: "Stream the audit log to Splunk, Datadog or an HTTPS endpoint (owners and admins)" },
  { id: "change:submit", label: "Submit non-code changes (config, flags, policy, database, IAM) through the gates" },
  { id: "change:observe", label: "Deliver cloud and cluster audit records for bypass detection (CloudTrail, Azure, GCP, Kubernetes)" },
  { id: "change:contracts", label: "Set config contracts for change targets (owners and admins)" },
  { id: "deploy:request", label: "Request governed deployments from CI or scripts (every gate still applies)" },
  { id: "deploy:outputs", label: "Report deployment outputs and read the previous stage's" },
  { id: "deploy:annotate", label: "Tag deployments and add notes" },
  { id: "slo:report", label: "Report SLO request counts from monitoring" },
  { id: "slo:manage", label: "Reset an environment's error budget with a reason (owners and admins)" },
  { id: "cert:read", label: "Read certificates and their expiry" },
  { id: "cert:manage", label: "Add and archive tracked certificates for the expiry gate (owners and admins)" },
  { id: "runbook:request", label: "Ask to run a runbook from an alert or script (a person always approves)" },
  { id: "secrets:read", label: "Let a running deployment read the V19 secrets its variables point at" },
  { id: "badge:manage", label: "Create, rotate or revoke deployment status badges (owners and admins)" },
] as const;

/** A release agent ships through the same gates as a person, as its owner, with no pairing click. */
const RELEASE_AGENT = { name: "release-agent", scopes: ["deploy:request", "deploy:annotate"], days: 90 };
type Key = { id: string; name: string; prefix: string; env: string; scopes: string[]; createdBy: string; lastUsedAt: string | null; expiresAt: string | null; revokedAt: string | null; createdAt: string; allowedCidrs?: string[] };

/** Create and revoke this workspace's API keys. The secret is shown exactly once. */
export function ApiKeysManager() {
  const [keys, setKeys] = useState<Key[] | null>(null);
  const [name, setName] = useState(""); const [scopes, setScopes] = useState<string[]>(["governance:read", "governance:request"]); const [days, setDays] = useState(30); const [allowedIps, setAllowedIps] = useState("");
  const [busy, setBusy] = useState(false); const [error, setError] = useState<string | null>(null); const [secret, setSecret] = useState<string | null>(null);
  const load = useCallback(async () => {
    const r = await fetch("/api/control/api-keys").then((x) => x.json()).catch(() => null);
    setKeys(r?.ok ? r.apiKeys : []);
  }, []);
  useEffect(() => { void load(); }, [load]);

  async function create() {
    setBusy(true); setError(null); setSecret(null);
    const r = await fetch("/api/control/api-keys", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name, scopes, expiresInDays: days, allowedIps }) }).then((x) => x.json()).catch(() => null);
    if (r?.ok) { setSecret(r.apiKey.plaintext); setName(""); setAllowedIps(""); await load(); } else setError(r?.error === "allowed_ips_invalid" ? `Allowed IP ranges must be addresses or CIDR ranges such as 203.0.113.0/24, at most 20${r?.entry ? ` (check ${r.entry})` : ""}.` : r?.error === "too_many_keys" ? "This workspace already has 20 active keys. Revoke one first." : r?.error === "governance_enrolled_credential_increase" ? "This workspace is enrolled in Governance, so new keys wait until key creation has reviewed Governance coverage. Revoking keys still works." : `Could not create the key (${r?.error ?? "error"}).`);
    setBusy(false);
  }
  async function revoke(id: string) {
    setBusy(true);
    await fetch(`/api/control/api-keys/${encodeURIComponent(id)}`, { method: "DELETE" }).catch(() => null);
    await load(); setBusy(false);
  }
  const now = Date.now();
  return (
    <div className="mt-6 grid gap-6 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
      <section aria-label="Create an API key" className="rounded-xl border border-white/8 p-5">
        <h2 className="text-sm font-medium text-zinc-100">Create a key</h2>
        <button type="button" onClick={() => { setName(RELEASE_AGENT.name); setScopes([...RELEASE_AGENT.scopes]); setDays(RELEASE_AGENT.days); }} className="mt-3 rounded-md border border-white/10 px-3 py-1.5 text-xs text-zinc-200">Release agent preset</button>
        <p className="mt-1 text-xs text-zinc-500">For releasing without the desktop app: deploys as you through every gate (merged pull request, tests, signed build, promotion order, approvals), and you can never approve its deployments yourself. Revoke it here at any time.</p>
        <label htmlFor="key-name" className="mt-4 block text-xs text-zinc-400">Name</label>
        <input id="key-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={80} placeholder="cursor-ci" className="mt-1 w-full rounded-md border border-white/10 bg-black/30 px-3 py-2 text-sm" />
        <fieldset className="mt-4"><legend className="text-xs text-zinc-400">Permissions</legend>
          {SCOPES.map((s) => <label key={s.id} className="mt-2 flex items-start gap-2 text-sm text-zinc-300"><input type="checkbox" checked={scopes.includes(s.id)} onChange={(e) => setScopes((p) => (e.target.checked ? [...p, s.id] : p.filter((x) => x !== s.id)))} className="mt-1" /><span>{s.label} <span className="font-mono text-xs text-zinc-500">{s.id}</span></span></label>)}
        </fieldset>
        <label htmlFor="key-days" className="mt-4 block text-xs text-zinc-400">Expires after</label>
        <select id="key-days" value={days} onChange={(e) => setDays(Number(e.target.value))} className="mt-1 w-full rounded-md border border-white/10 bg-black/30 px-3 py-2 text-sm">{[7, 30, 60, 90].map((d) => <option key={d} value={d}>{d} days</option>)}</select>
        <label htmlFor="key-ips" className="mt-4 block text-xs text-zinc-400">Allowed IP ranges (optional)</label>
        <input id="key-ips" value={allowedIps} onChange={(e) => setAllowedIps(e.target.value)} maxLength={1200} placeholder="203.0.113.0/24, 2001:db8::/48" aria-describedby="key-ips-help" spellCheck={false} className="mt-1 w-full rounded-md border border-white/10 bg-black/30 px-3 py-2 font-mono text-sm" />
        <p id="key-ips-help" className="mt-1 text-xs text-zinc-500">Leave empty to allow any address. With ranges, requests from anywhere else are refused and logged.</p>
        <button type="button" disabled={busy || !name.trim() || scopes.length === 0} onClick={() => void create()} className="mt-4 rounded-md bg-zinc-100 px-4 py-2 text-sm font-medium text-zinc-950 disabled:opacity-50">Create key</button>
        {error && <p role="alert" className="mt-3 text-sm text-rose-300">{error}</p>}
        {secret && <div role="status" className="mt-4 rounded-md border border-amber-300/30 bg-amber-300/5 p-3"><p className="text-xs text-amber-200">Copy this key now. It will not be shown again.</p><code className="mt-2 block break-all font-mono text-xs text-zinc-100">{secret}</code></div>}
      </section>
      <section aria-label="Workspace API keys" className="rounded-xl border border-white/8 p-5">
        <h2 className="text-sm font-medium text-zinc-100">Keys</h2>
        {keys === null ? <p className="mt-3 text-sm text-zinc-500">Loading…</p> : keys.length === 0 ? <p className="mt-3 text-sm text-zinc-500">No keys yet.</p> :
          <ul className="mt-3 divide-y divide-white/6">{keys.map((k) => {
            const state = k.revokedAt ? "revoked" : k.expiresAt && new Date(k.expiresAt).getTime() <= now ? "expired" : "active";
            return <li key={k.id} className="flex flex-wrap items-center justify-between gap-2 py-3 text-sm">
              <div><p className="text-zinc-100">{k.name} <span className="font-mono text-xs text-zinc-500">{k.prefix}…</span></p><p className="text-xs text-zinc-500">{k.scopes.join(", ")} · by {k.createdBy} · {state === "active" && k.expiresAt ? `expires ${k.expiresAt.slice(0, 10)}` : state}{k.lastUsedAt ? ` · last used ${k.lastUsedAt.slice(0, 10)}` : ""}{k.allowedCidrs?.length ? ` · only from ${k.allowedCidrs.join(", ")}` : ""}</p></div>
              {state === "active" && <button type="button" disabled={busy} onClick={() => { if (window.confirm(`Revoke the key "${k.name}"? Anything using it (CI, scripts, agents) stops working immediately. This can't be undone.`)) void revoke(k.id); }} className="rounded-md border border-white/15 px-3 py-1 text-xs text-zinc-200">Revoke</button>}
            </li>;
          })}</ul>}
      </section>
    </div>
  );
}
