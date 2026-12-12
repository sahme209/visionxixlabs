import { ALLOWED_IPS_HELP, ALLOWED_IPS_LABEL, ALLOWED_IPS_PLACEHOLDER, ROTATE_HELP, ROTATION_OVERLAP_CHOICES, apiKeyErrorText, keyHealthText, rotateErrorText } from "../../../lib/security/apiKeyCopy";
import { KeyLifelines } from "./KeyLifelines";
import { Notice } from "./Notice";
import { keyHealth } from "../../../lib/security/apiKeyRotation";
import { useCallback, useEffect, useRef, useState } from "react";
import { SkeletonRows } from "./SkeletonRows";
import { API_KEY_SCOPE_LABELS } from "../../../lib/security/apiKeyScopeLabels";
import { cockpitOrigin } from "../lib/cockpitOrigin";
import { desktopClient, type WorkspaceApiKey, type WorkspaceDeploymentCheck, type WorkspaceRollout, type WorkspaceRunbook, type WorkspaceTenant } from "../lib/desktopClient";
import { ExternalLink } from "./Primitives";
import { runStateLabel } from "../lib/releaseLabels";

/**
 * Desktop screens for API keys, deployment checks, workspace runbooks, tenants and live rollouts: the same records the web
 * cockpit manages, so a team can run V19 from the desktop app alone. Keys can be created and revoked
 * here; checks, runbooks and tenants are listed here and edited in the cockpit, where their editors live.
 */

type Load<T> = { state: "loading" } | { state: "error"; error: string } | { state: "ready"; data: T };

function useLoad<T>(read: () => Promise<{ ok: true; data: T } | { ok: false; error: string }>, attempt: number): Load<T> {
  const [load, setLoad] = useState<Load<T>>({ state: "loading" });
  useEffect(() => {
    let live = true;
    setLoad({ state: "loading" });
    Promise.resolve().then(read).then(
      (r) => { if (live) setLoad(r.ok ? { state: "ready", data: r.data } : { state: "error", error: r.error }); },
      () => { if (live) setLoad({ state: "error", error: "unavailable" }); },
    );
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [attempt]);
  return load;
}

const panel = "rounded-xl border border-white/6 bg-white/[0.02]";
const field = "mt-1 w-full rounded-lg border border-white/10 bg-black/30 px-3 py-2 text-xs text-zinc-200 outline-hidden";
const button = "rounded-lg border border-white/10 px-3 py-2 text-xs text-zinc-200 hover:bg-white/6 disabled:opacity-50";
const when = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleString() : "never");

function Problem({ what, onRetry }: { what: string; onRetry: () => void }) {
  return <Notice tone="warning" onRetry={onRetry}>{what} couldn&apos;t be loaded. Nothing is assumed about them.</Notice>;
}

function CockpitLink({ path, label }: { path: string; label: string }) {
  return <ExternalLink href={`${cockpitOrigin()}${path}`} className="text-xs text-zinc-300 underline">{label}</ExternalLink>;
}


type ScopeId = (typeof API_KEY_SCOPE_LABELS)[number]["id"];
/** The permissions grouped by what the key is for, so a person scans four short lists instead of one long one. */
const GROUPED_SCOPES: ReadonlyArray<{ title: string; scopes: readonly ScopeId[] }> = [
  { title: "AI agents and approvals", scopes: ["governance:request", "governance:read", "runbook:request", "policy:propose"] },
  { title: "CI and deployments", scopes: ["deploy:request", "deploy:outputs", "deploy:annotate", "deploy:slots", "checks:report", "pipeline:read", "release_gate:read", "config:read", "secrets:read", "hosting:read", "hosting:variables", "badge:manage"] },
  { title: "Changes, incidents and reliability", scopes: ["change:submit", "change:record", "change:observe", "change:contracts", "flags:flip", "flags:read", "freeze:start", "slo:report", "slo:manage", "cert:read", "cert:manage"] },
  { title: "Audit, identity, cost and webhooks", scopes: ["audit:read", "audit:streams", "scim:provision", "usage:read", "webhook:read"] },
];
/** Any permission added later without a group still shows, under "Other", rather than silently disappearing. */
export const SCOPE_GROUPS: ReadonlyArray<{ title: string; scopes: readonly string[] }> = (() => {
  const grouped = new Set<string>(GROUPED_SCOPES.flatMap((g) => g.scopes));
  const other = API_KEY_SCOPE_LABELS.map((s) => s.id).filter((id) => !grouped.has(id));
  return other.length ? [...GROUPED_SCOPES, { title: "Other", scopes: other }] : GROUPED_SCOPES;
})();
/** One-click starting points for the most common keys. A person can still tick or untick anything after. */
const SCOPE_PRESETS: ReadonlyArray<{ label: string; scopes: readonly ScopeId[] }> = [
  { label: "Coding agent", scopes: ["governance:read", "governance:request"] },
  { label: "CI pipeline", scopes: ["governance:read", "deploy:request", "deploy:outputs", "checks:report"] },
  { label: "SIEM export", scopes: ["audit:read"] },
];
const SCOPE_LABEL = new Map<string, string>(API_KEY_SCOPE_LABELS.map((s) => [s.id, s.label]));
const DAY = 86_400_000;

/** Expiry in words, emphasised inside a week, so a key about to stop working is noticed before CI breaks. */
function expiryText(iso: string | null, now: number): { text: string; tone: string } {
  if (!iso) return { text: "no expiry", tone: "text-zinc-500" };
  const left = Date.parse(iso) - now;
  if (!Number.isFinite(left)) return { text: "expiry unknown", tone: "text-zinc-500" };
  const days = Math.ceil(left / DAY);
  if (days <= 1) return { text: "expires within a day", tone: "font-medium text-zinc-100" };
  if (days <= 7) return { text: `expires in ${days} days`, tone: "font-medium text-zinc-100" };
  return { text: `expires ${new Date(iso).toLocaleDateString()}`, tone: "text-zinc-500" };
}

/** Settings → API keys. Owners and admins create (secret shown once) and revoke keys. */
export function ApiKeysSection({ canManage }: { canManage: boolean }) {
  const [attempt, setAttempt] = useState(0);
  const load = useLoad(() => desktopClient.listApiKeys(), attempt);
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState("");
  const [scopes, setScopes] = useState<string[]>(["governance:read", "governance:request"]);
  const [days, setDays] = useState(30);
  const [env, setEnv] = useState<"live" | "test">("live");
  const [allowedIps, setAllowedIps] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState<{ name: string; plaintext: string } | null>(null);
  const [copied, setCopied] = useState(false);
  const [confirmRevoke, setConfirmRevoke] = useState<string | null>(null);
  const [rotating, setRotating] = useState<string | null>(null);
  const [overlap, setOverlap] = useState(24);
  const [rotated, setRotated] = useState<{ name: string; plaintext: string; oldEndsAt: string } | null>(null);
  const reload = useCallback(() => setAttempt((a) => a + 1), []);
  const secretRef = useRef<HTMLDivElement | null>(null);
  const copyRef = useRef<HTMLButtonElement | null>(null);
  const shownSecret = created?.plaintext ?? rotated?.plaintext ?? null;
  // A new secret is shown once: bring it to where the person is looking and put the keyboard on Copy.
  useEffect(() => {
    if (!shownSecret) return;
    secretRef.current?.scrollIntoView?.({ behavior: "smooth", block: "nearest" });
    copyRef.current?.focus({ preventScroll: true });
  }, [shownSecret]);

  if (!canManage) return <p className="text-sm text-zinc-400">Only workspace owners and admins can manage API keys.</p>;

  const create = async () => {
    setBusy(true); setError(null); setCreated(null); setCopied(false);
    try {
      const r = await desktopClient.createApiKey({ name: name.trim(), scopes, expiresInDays: days, env, ...(allowedIps.trim() ? { allowedIps: allowedIps.trim() } : {}) });
      if (!r.ok) { setError(apiKeyErrorText(r.error)); return; }
      setCreated({ name: name.trim(), plaintext: r.data.apiKey.plaintext });
      setName(""); setCreating(false);
      reload();
    } finally { setBusy(false); }
  };
  const revoke = async (key: WorkspaceApiKey) => {
    setBusy(true); setError(null);
    try {
      const r = await desktopClient.revokeApiKey(key.id);
      if (!r.ok && r.error !== "not_found") { setError(`${key.name} wasn't revoked. Try again shortly.`); return; }
      setConfirmRevoke(null);
      reload();
    } finally { setBusy(false); }
  };
  const rotate = async (key: WorkspaceApiKey) => {
    setBusy(true); setError(null); setRotated(null); setCopied(false);
    try {
      const r = await desktopClient.rotateApiKey(key.id, overlap);
      if (!r.ok) { setError(rotateErrorText(r.error)); return; }
      setRotated({ name: key.name, plaintext: r.data.apiKey.plaintext, oldEndsAt: r.data.oldKeyEndsAt });
      setRotating(null);
      reload();
    } finally { setBusy(false); }
  };
  const copy = async () => {
    const secret = created?.plaintext ?? rotated?.plaintext;
    if (!secret) return;
    try { await navigator.clipboard.writeText(secret); setCopied(true); } catch { setCopied(false); }
  };
  const daysValid = Number.isInteger(days) && days >= 1 && days <= 90;

  const now = Date.now();
  const active = load.state === "ready" ? load.data.apiKeys.filter((k) => !k.revokedAt && (!k.expiresAt || Date.parse(k.expiresAt) > now)) : [];
  const ended = load.state === "ready" ? load.data.apiKeys.filter((k) => !active.includes(k)) : [];

  return (
    <div data-settings-api-keys className="space-y-4">
      <p className="text-xs leading-5 text-zinc-400">Keys let CI pipelines and AI agents ask V19 before acting.</p>
      <details className="craft-how"><summary>How it works</summary><p>A key gets only the permissions you tick and always expires. Whoever creates a key can&apos;t approve requests made with it while the workspace has another owner or admin.</p></details>
      {load.state === "ready" && load.data.apiKeys.length > 0 && <KeyLifelines keys={load.data.apiKeys} onNeed={(need) => {
        const k = load.data.apiKeys.find((x) => x.id === need.keyId);
        if (!k) return;
        setError(null);
        // A rotated key still in use only needs showing: it can't be rotated again, and revoking it would break whatever still uses it.
        if (need.kind === "swap") { setConfirmRevoke(null); setRotating(null); }
        else if (need.kind !== "revoke") { setConfirmRevoke(null); setRotating(k.id); } else { setRotating(null); setConfirmRevoke(k.id); }
        document.getElementById(`key-${k.id}`)?.scrollIntoView({ behavior: "smooth", block: "center" });
      }} />}
      <section aria-labelledby="api-keys-active-title">
        <div className="flex items-center justify-between gap-3">
          <h3 id="api-keys-active-title" className="text-sm text-zinc-200">Active keys{load.state === "ready" ? <span className="ml-2 text-xs text-zinc-500">{active.length} of 20</span> : null}</h3>
          {!creating && <button type="button" data-help-id="settings.api-keys.new" className={button} onClick={() => { setCreating(true); setError(null); }}>New key</button>}
        </div>
        {created && (
          <div ref={secretRef} data-api-key-secret className="mt-3 rounded-xl border border-emerald-500/20 bg-emerald-500/10 p-4 text-xs text-emerald-100" aria-live="polite">
            <p><strong>{created.name}</strong> was created. Copy the secret now: V19 never shows it again.</p>
            <code className="mt-2 block break-all rounded bg-black/40 p-2 font-mono text-[12px]">{created.plaintext}</code>
            <div className="mt-2 flex gap-2"><button ref={copyRef} type="button" className="btn-primary btn-sm" onClick={() => void copy()}>{copied ? "Copied" : "Copy secret"}</button><button type="button" className={button} onClick={() => { setCreated(null); setCopied(false); }}>I&apos;ve stored it</button></div>
          </div>
        )}
        {rotated && (
          <div ref={secretRef} data-api-key-secret className="mt-3 rounded-xl border border-emerald-500/20 bg-emerald-500/10 p-4 text-xs text-emerald-100" aria-live="polite">
            <p><strong>{rotated.name}</strong> was rotated. Copy the new secret now: V19 never shows it again. The old key {Date.parse(rotated.oldEndsAt) <= Date.now() + 60_000 ? "has stopped working" : `works until ${new Date(rotated.oldEndsAt).toLocaleString()}`}.</p>
            <code className="mt-2 block break-all rounded bg-black/40 p-2 font-mono text-[12px]">{rotated.plaintext}</code>
            <div className="mt-2 flex gap-2"><button ref={copyRef} type="button" className="btn-primary btn-sm" onClick={() => void copy()}>{copied ? "Copied" : "Copy secret"}</button><button type="button" className={button} onClick={() => { setRotated(null); setCopied(false); }}>I&apos;ve stored it</button></div>
          </div>
        )}
        {creating && (
          <section aria-labelledby="api-keys-new-title" className={`${panel} mt-3 p-4`}>
            <h3 id="api-keys-new-title" className="text-sm text-zinc-200">New key</h3>
            <label className="mt-3 block text-xs text-zinc-400">Name<input data-help-id="settings.api-keys.name" value={name} onChange={(e) => setName(e.target.value)} maxLength={80} placeholder="github-actions-deploy" className={field} autoFocus /></label>
            <fieldset className="mt-4"><legend className="text-xs text-zinc-400">Permissions <span className="text-zinc-500">({scopes.length} ticked)</span></legend>
              <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-zinc-500">Start from
                {SCOPE_PRESETS.map((preset) => <button key={preset.label} type="button" className="rounded-full border border-white/10 px-2.5 py-1 text-zinc-300 hover:bg-white/6" onClick={() => setScopes([...preset.scopes])}>{preset.label}</button>)}
              </div>
              <div className="mt-3 grid gap-4 lg:grid-cols-2">
                {SCOPE_GROUPS.map((group) => (
                  <div key={group.title}>
                    <p className="text-[11px] font-medium uppercase tracking-wide text-zinc-500">{group.title}</p>
                    <div className="mt-1.5 grid gap-1">
                      {group.scopes.map((id) => (
                        <label key={id} className="flex items-start gap-2 text-xs text-zinc-300">
                          <input type="checkbox" checked={scopes.includes(id)} onChange={(e) => setScopes((cur) => e.target.checked ? [...cur, id] : cur.filter((x) => x !== id))} className="mt-0.5" />
                          <span><span className="font-mono text-zinc-500">{id}</span> {SCOPE_LABEL.get(id)}</span>
                        </label>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            </fieldset>
            <div className="mt-4 grid grid-cols-2 gap-3">
              <label className="block text-xs text-zinc-400">Expires after (days, 1 to 90)<input type="number" min={1} max={90} value={days} onChange={(e) => setDays(Number(e.target.value))} className={field} /></label>
              <label className="block text-xs text-zinc-400">Mode<select value={env} onChange={(e) => setEnv(e.target.value === "test" ? "test" : "live")} className={field}><option value="live">Live</option><option value="test">Test</option></select></label>
            </div>
            <label className="mt-3 block text-xs text-zinc-400">{ALLOWED_IPS_LABEL}<input value={allowedIps} onChange={(e) => setAllowedIps(e.target.value)} maxLength={1200} placeholder={ALLOWED_IPS_PLACEHOLDER} aria-describedby="api-key-ips-help" spellCheck={false} className={`${field} font-mono`} /></label>
            <p id="api-key-ips-help" className="mt-1 text-xs text-zinc-500">{ALLOWED_IPS_HELP}</p>
            {error && <p role="alert" className="mt-3 flex items-center gap-2 text-xs text-zinc-200"><span aria-hidden="true" className="h-2 w-2 shrink-0 rounded-full bg-[color:var(--status-red)]" />{error}</p>}
            <div className="mt-4 flex flex-wrap items-center gap-2">
              <button type="button" disabled={busy || !name.trim() || scopes.length === 0 || !daysValid} onClick={() => void create()} className="btn-primary btn-sm">{busy ? "Creating…" : "Create key"}</button>
              <button type="button" disabled={busy} onClick={() => { setCreating(false); setError(null); }} className={button}>Cancel</button>
              {!name.trim() ? <span className="text-xs text-zinc-500">Give the key a name.</span> : scopes.length === 0 ? <span className="text-xs text-zinc-500">Tick at least one permission.</span> : !daysValid ? <span className="text-xs text-zinc-500">Keys last between 1 and 90 days.</span> : null}
            </div>
          </section>
        )}
        <div className="mt-3">
          {load.state === "loading" && <SkeletonRows rows={3} label="Loading keys…" />}
          {load.state === "error" && <Problem what="This workspace's keys" onRetry={reload} />}
          {load.state === "ready" && (
            <div className={panel}>
              {active.length === 0 ? <p className="craft-empty-line p-4">No active keys. Create one for a CI pipeline or a coding agent with New key.</p> : active.map((k) => {
                const expiry = expiryText(k.expiresAt, now);
                const advice = keyHealthText(keyHealth({ createdAt: new Date(k.createdAt), expiresAt: k.expiresAt ? new Date(k.expiresAt) : null, revokedAt: null, rotatedAt: k.rotatedAt ? new Date(k.rotatedAt) : null, lastUsedAt: k.lastUsedAt ? new Date(k.lastUsedAt) : null }, new Date(now)));
                return (
                  <div key={k.id} id={`key-${k.id}`} data-fresh={(created?.name === k.name && !k.lastUsedAt) || undefined} className="api-key-row flex flex-wrap items-center gap-4 border-b border-white/4.5 px-4 py-3 last:border-b-0">
                    <div className="min-w-0 flex-1">
                      <p className="text-sm text-zinc-200">{k.name} <span className="font-mono text-xs text-zinc-500">{k.prefix}…</span>{k.env === "test" && <span className="ml-2 rounded border border-white/10 px-1.5 text-[12px] text-zinc-400">test</span>}</p>
                      <p className="mt-1 text-xs text-zinc-500"><span title={k.scopes.map((id) => `${id}: ${SCOPE_LABEL.get(id) ?? id}`).join("\n")}>{k.scopes.length === 1 ? k.scopes[0] : `${k.scopes.length} permissions`}</span> · created by {k.createdBy} · {k.lastUsedAt ? `last used ${when(k.lastUsedAt)}` : "never used"} · <span className={expiry.tone}>{expiry.text}</span>{k.allowedCidrs.length ? ` · only from ${k.allowedCidrs.join(", ")}` : ""}</p>
                      {advice && <p data-key-advice className="mt-1 text-xs font-medium text-zinc-200">{advice}</p>}
                      {error && !creating && (rotating === k.id || confirmRevoke === k.id) && <p role="alert" className="mt-2 flex items-center gap-2 text-xs text-zinc-200"><span aria-hidden="true" className="h-2 w-2 shrink-0 rounded-full bg-[color:var(--status-red)]" />{error}</p>}
                      {rotating === k.id && (
                        <div className="mt-3 space-y-2">
                          <p className="text-xs text-zinc-400">{ROTATE_HELP}</p>
                          <label className="block text-xs text-zinc-400">When the old key stops<select value={overlap} onChange={(e) => setOverlap(Number(e.target.value))} className={field}>{ROTATION_OVERLAP_CHOICES.map((c) => <option key={c.hours} value={c.hours}>{c.label}</option>)}</select></label>
                          <div className="flex gap-2"><button type="button" disabled={busy} onClick={() => void rotate(k)} className={button}>Rotate now</button><button type="button" disabled={busy} onClick={() => setRotating(null)} className={button}>Cancel</button></div>
                        </div>
                      )}
                    </div>
                    {confirmRevoke === k.id
                      ? <div className="flex items-center gap-2"><span className="text-xs text-zinc-400">Anything using it stops working.</span><button type="button" disabled={busy} onClick={() => void revoke(k)} className="rounded-lg bg-red-500/90 px-3 py-2 text-xs font-medium text-white hover:bg-red-500 disabled:opacity-50">Revoke now</button><button type="button" disabled={busy} onClick={() => setConfirmRevoke(null)} className={button}>Keep</button></div>
                      : <div className="flex gap-2">{!k.rotatedAt && <button type="button" disabled={busy} onClick={() => { setRotating(rotating === k.id ? null : k.id); setError(null); }} className={button} aria-expanded={rotating === k.id} aria-label={`Rotate ${k.name}`}>Rotate</button>}<button type="button" disabled={busy} onClick={() => setConfirmRevoke(k.id)} className={button} aria-label={`Revoke ${k.name}`}>Revoke</button></div>}
                  </div>
                );
              })}
              {ended.length > 0 && <p className="border-t border-white/4.5 px-4 py-2 text-[12px] text-zinc-500">{ended.length} revoked or expired {ended.length === 1 ? "key is" : "keys are"} kept for the audit trail.</p>}
            </div>
          )}
        </div>
        {error && !creating && !rotating && !confirmRevoke && <p role="alert" className="mt-3 flex items-center gap-2 text-xs text-zinc-200"><span aria-hidden="true" className="h-2 w-2 shrink-0 rounded-full bg-[color:var(--status-red)]" />{error}</p>}
      </section>
    </div>
  );
}

const CHECK_STATUS_TONE: Record<string, string> = { passed: "text-emerald-300", success: "text-emerald-300", failed: "text-red-300", failure: "text-red-300" };

/** Settings → Delivery → Checks. Read here; created and edited in the cockpit. */
export function DeploymentChecksSection() {
  const [attempt, setAttempt] = useState(0);
  const checks = useLoad(() => desktopClient.listDeploymentCheckCatalog(), attempt);
  const reload = () => setAttempt((a) => a + 1);
  return (
    <div data-settings-checks className="space-y-6">
      <section aria-label="Deployment checks">
        <div className="flex items-baseline justify-between"><h3 className="text-sm text-zinc-200">Deployment checks</h3><CockpitLink path="/control/checks" label="Add or edit checks in the cockpit" /></div>
        <p className="mt-1 text-xs leading-5 text-zinc-500">Checks your CI reports for each commit. A blocking check must pass before V19 dispatches a deploy; an advisory one is shown but never blocks.</p>
        <div className="mt-3">
          {checks.state === "loading" && <SkeletonRows rows={3} label="Loading checks…" />}
          {checks.state === "error" && <Problem what="Checks" onRetry={reload} />}
          {checks.state === "ready" && (checks.data.checks.length === 0
            ? <p className="craft-empty-line">No checks yet. Add one in the cockpit, or keep them in Git as checks as code.</p>
            : <ul className={panel}>{checks.data.checks.map((c: WorkspaceDeploymentCheck) => (
                <li key={c.key} className="border-b border-white/4.5 px-4 py-3 text-xs last:border-b-0">
                  <p className="text-sm text-zinc-200">{c.name} <span className="font-mono text-xs text-zinc-500">{c.key}</span></p>
                  <p className="mt-1 text-zinc-500">{c.kind} · {c.stage} · {c.mode === "blocking" ? "blocking" : "advisory"}{c.enabled ? "" : " · turned off"} · version {c.version}</p>
                  <p className="mt-1 text-zinc-400">{c.latest === undefined ? "Latest result couldn't be loaded."
                    : c.latest === null ? "No result reported yet."
                    : <>Latest: <span className={CHECK_STATUS_TONE[c.latest.status] ?? "text-zinc-300"}>{c.latest.status}</span>{c.latest.commit ? <> on <span className="font-mono">{c.latest.commit.slice(0, 12)}</span></> : null} at {when(c.latest.reportedAt)}{c.latest.runUrl && <>{" "}<ExternalLink href={c.latest.runUrl} className="underline">run</ExternalLink></>}</>}</p>
                </li>
              ))}</ul>)}
        </div>
      </section>
    </div>
  );
}

/**
 * The workspace's approval-gated runbooks (incident, failed-deploy and freeze procedures), shown on the
 * Runbooks screen beside saved instructions so runbooks live in one place. Read here; written and run in the cockpit.
 */
export function WorkspaceRunbooksSection() {
  const [attempt, setAttempt] = useState(0);
  const runbooks = useLoad(() => desktopClient.listRunbooks(), attempt);
  const reload = () => setAttempt((a) => a + 1);
  return (
    <div data-workspace-runbooks>
      <section aria-label="Procedures with approvals">
        <div className="flex items-baseline justify-between"><h3 className="text-sm text-zinc-200">Procedures with approvals</h3><CockpitLink path="/control/runbooks" label="Write or run runbooks in the cockpit" /></div>
        <p className="mt-1 text-xs leading-5 text-zinc-500">Your team&apos;s procedures for failed deploys, incidents and freezes, with the approval each step needs. A runbook with a workflow starts it only after its approvals are given.</p>
        <div className="mt-3">
          {runbooks.state === "loading" && <SkeletonRows rows={3} label="Loading runbooks…" />}
          {runbooks.state === "error" && <Problem what="Runbooks" onRetry={reload} />}
          {runbooks.state === "ready" && (runbooks.data.runbooks.length === 0
            ? <p className="craft-empty-line">No runbooks yet.</p>
            : <ul className={panel}>{runbooks.data.runbooks.map((r: WorkspaceRunbook) => (
                <li key={r.key} className="border-b border-white/4.5 px-4 py-3 text-xs last:border-b-0">
                  <p className="text-sm text-zinc-200">{r.title} <span className="font-mono text-xs text-zinc-500">{r.key} v{r.version}</span>{!r.enabled && <span className="ml-2 text-zinc-500">turned off</span>}</p>
                  {r.invalid ? <p className="mt-1 text-amber-300">This runbook no longer passes validation. Open it in the cockpit to fix it.</p> : <>
                    <p className="mt-1 text-zinc-500">{r.steps.length} {r.steps.length === 1 ? "step" : "steps"}{r.approvals && r.approvals.gated > 0 ? `, ${r.approvals.gated} needing approval (${r.approvals.strongest === "two_admins" ? "two different admins" : "one admin"})` : ", no approvals"}{r.execution ? ` · runs ${r.execution.workflowFile} in ${r.execution.repository} for ${r.execution.environments.join(", ")}` : ""}</p>
                    <ol className="mt-2 list-decimal pl-5 text-zinc-400">{r.steps.map((s, i) => <li key={i}>{s.title}{s.approval !== "none" && <span className="text-zinc-500"> ({s.approval === "two_admins" ? "two admins approve" : "an admin approves"})</span>}</li>)}</ol>
                  </>}
                  {r.recentRuns && r.recentRuns.length > 0 && <p className="mt-2 text-zinc-500">Recent runs: {r.recentRuns.map((run) => `${runStateLabel(run.status)} (${when(run.createdAt)})`).join("; ")}</p>}
                </li>
              ))}</ul>)}
        </div>
      </section>
    </div>
  );
}

/** Settings → Tenants. Each tenant, its rollout ring and environments, and what they run now. */
export function TenantsSection() {
  const [attempt, setAttempt] = useState(0);
  const load = useLoad(() => desktopClient.listTenants(), attempt);
  const [showArchived, setShowArchived] = useState(false);
  return (
    <div data-settings-tenants className="space-y-4">
      <div className="flex items-baseline justify-between">
        <div className="min-w-0"><p className="text-xs leading-5 text-zinc-400">Customers you run dedicated environments for.</p><details className="craft-how"><summary>How it works</summary><p>Their environments are tagged with the tenant and its rollout ring, so approvals, change windows, variable sets and ring-by-ring rollouts apply to them like any other environment.</p></details></div>
        <CockpitLink path="/control/tenants" label="Onboard tenants in the cockpit" />
      </div>
      {load.state === "loading" && <SkeletonRows rows={3} label="Loading tenants…" />}
      {load.state === "error" && <Problem what="Tenants" onRetry={() => setAttempt((a) => a + 1)} />}
      {load.state === "ready" && (() => {
        const shown = load.data.tenants.filter((t: WorkspaceTenant) => showArchived || !t.archived);
        const archived = load.data.tenants.length - load.data.tenants.filter((t) => !t.archived).length;
        return <>
          {shown.length === 0 ? <p className="craft-empty-line">No tenants yet.</p> : <ul className={panel}>{shown.map((t) => (
            <li key={t.slug} className="border-b border-white/4.5 px-4 py-3 text-xs last:border-b-0">
              <p className="text-sm text-zinc-200">{t.name} <span className="font-mono text-xs text-zinc-500">{t.slug}</span> <span className="text-zinc-500">{t.ring === null ? "no ring" : `ring ${t.ring}`}</span>{t.archived && <span className="ml-2 text-zinc-500">archived</span>}</p>
              {t.environments.length === 0 ? <p className="craft-empty-line mt-1">No environments.</p> : <ul className="mt-2 space-y-1">{t.environments.map((e) => (
                <li key={e.slug} className="text-zinc-400"><span className="text-zinc-300">{e.name}</span> <span className="text-zinc-500">({e.tier})</span>: {e.releases.length === 0 ? <span className="text-zinc-500">nothing deployed yet</span> : e.releases.map((rel) => `${rel.repository} ${(rel.commit ?? rel.ref ?? "").slice(0, 12)}`).join(", ")}</li>
              ))}</ul>}
            </li>
          ))}</ul>}
          {archived > 0 && <label className="flex items-center gap-2 text-xs text-zinc-400"><input type="checkbox" checked={showArchived} onChange={(e) => setShowArchived(e.target.checked)} />Show {archived} archived {archived === 1 ? "tenant" : "tenants"}</label>}
        </>;
      })()}
    </div>
  );
}

const CONTROL_DONE: Record<string, string> = {
  pause: "Paused. Traffic stays where it is from the workflow's next step; a failing metric still rolls back.",
  resume: "Resumed. V19 decides each step from the metrics again.",
  promote: "Promoted. The workflow sends all traffic to the new version at its next step.",
  abort: "Aborted. The workflow sends all traffic back to the running version at its next step.",
};
const CONTROL_ERROR: Record<string, string> = {
  deployment_finished: "That deployment has finished.",
  rollout_finished: "That rollout already promoted or rolled back.",
  rollout_not_configured: "That environment no longer uses a native rollout.",
  owner_or_admin_required: "Only owners and admins can control rollouts.",
};

/** Canary and blue-green rollouts V19 is steering, with pause, resume, promote and abort for owners and admins. */
export function RolloutsSection() {
  const [attempt, setAttempt] = useState(0);
  const load = useLoad(() => desktopClient.listRollouts(), attempt);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const control = async (r: WorkspaceRollout, c: "pause" | "resume" | "promote" | "abort") => {
    setBusy(true); setMessage(null);
    const res = await desktopClient.controlRollout(r.executionId, c).catch(() => ({ ok: false as const, error: "unavailable" }));
    setMessage(res.ok ? CONTROL_DONE[c] : CONTROL_ERROR[res.error] ?? "The control couldn't be saved. Nothing was changed.");
    setBusy(false); setAttempt((a) => a + 1);
  };
  return (
    <div data-settings-rollouts className="space-y-4">
      <div className="flex items-baseline justify-between gap-3">
        <div className="min-w-0"><p className="text-xs leading-5 text-zinc-400">Deployments to environments tagged rollout:canary or rollout:blue-green.</p><details className="craft-how"><summary>How it works</summary><p>Each minute the workflow reports error counts and V19 decides whether to hold, shift more traffic, promote or roll back. Without enough traffic or metrics it holds, then rolls back rather than promote blind.</p></details></div>
        <button type="button" onClick={() => setAttempt((a) => a + 1)} className={button}>Refresh</button>
      </div>
      {message && <p role="status" className="text-xs text-zinc-300">{message}</p>}
      {load.state === "loading" && <SkeletonRows rows={3} label="Loading rollouts…" />}
      {load.state === "error" && <Problem what="Rollouts" onRetry={() => setAttempt((a) => a + 1)} />}
      {load.state === "ready" && (load.data.rollouts.length === 0 ? <p className="craft-empty-line">No rollouts are running.</p> : <ul className={panel}>{load.data.rollouts.map((r) => {
        const finished = r.progress.phase === "finished";
        return (
          <li key={r.executionId} className="border-b border-white/4.5 px-4 py-3 text-xs last:border-b-0">
            <p className="text-sm text-zinc-200">{r.repositoryFullName}{r.sourceCommitSha ? <span className="font-mono text-xs text-zinc-500"> {r.sourceCommitSha.slice(0, 7)}</span> : null} <span className="text-zinc-500">to {r.environment.name}</span></p>
            <p className="mt-1 text-zinc-400">{r.strategy === "blue_green" ? "Blue-green" : "Canary"} · {r.weight}% on the new version{r.manual === "pause" ? " · paused" : ""}{r.steps.length > 0 ? ` · steps ${r.steps.join(", ")}%` : ""}</p>
            {r.policyError && <p className="mt-1 text-amber-300">{r.policyError}</p>}
            <p className="mt-1 text-zinc-300">{r.progress.phase === "finished" ? (r.progress.decision.action === "promote" ? "Promoted." : "Rolled back.") : r.progress.phase === "not_started" ? "Waiting for the workflow's first report." : r.lastReason}</p>
            {load.data.canControl && !finished && <div className="mt-2 flex flex-wrap gap-2">
              {r.manual === "pause"
                ? <button type="button" disabled={busy} onClick={() => void control(r, "resume")} className={button}>Resume</button>
                : <button type="button" disabled={busy} onClick={() => void control(r, "pause")} className={button}>Pause</button>}
              <button type="button" disabled={busy} onClick={() => void control(r, "promote")} className={button}>Promote now</button>
              <button type="button" disabled={busy} onClick={() => void control(r, "abort")} className={button} aria-label={`Abort and roll back ${r.repositoryFullName} to ${r.environment.name}`}>Abort and roll back</button>
            </div>}
          </li>);
      })}</ul>)}
    </div>
  );
}
