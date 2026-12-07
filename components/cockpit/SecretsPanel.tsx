"use client";
import { useCallback, useEffect, useState } from "react";
import type { SecretsOverview, SecretView } from "@/lib/secrets/secretsViews";
import { blockedText, consumerKindLabel, formatWhen, requestActionLabel, requestStatusLabel, rotationLabel, secretsErrorText } from "@/lib/secrets/secretsPresentation";

/**
 * V19 Secrets in the cockpit: set up and change secrets (owners and admins), see versions, rotation and which
 * workloads still run an older version. Values are typed here once and never shown again.
 */

type Draft = { mode: "set" | "rollback" | "delete"; name: string; environmentId: string; value: string; rollbackToVersion: number | null; reason: string };

async function post(body: Record<string, unknown>): Promise<{ ok: boolean; error?: string; detail?: string; data?: { status?: string; blockedReason?: string | null; blockedDetail?: string | null } }> {
  const res = await fetch("/api/control/secrets", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).catch(() => null);
  return (res ? await res.json().catch(() => null) : null) ?? { ok: false, error: "network" };
}

async function fetchSecrets(): Promise<{ data: SecretsOverview | null; error?: string }> {
  const res = await fetch("/api/control/secrets", { cache: "no-store" }).catch(() => null);
  const body = res ? await res.json().catch(() => null) as { ok?: boolean; data?: SecretsOverview; error?: string } | null : null;
  return body?.ok && body.data ? { data: body.data } : { data: null, error: body?.error };
}

const toneTip = (s: SecretView) => s.reusedInNonProduction ? "The same value is used outside production" : s.rotation.status === "overdue" ? "Rotation is overdue" : s.rotation.status === "due_soon" ? "Rotation is due soon" : s.pending ? "A change is waiting" : !s.rotationComplete ? "Rotation has started and isn't finished" : "In good standing";
const tone = (s: SecretView) => s.rotation.status === "overdue" || s.reusedInNonProduction ? "red" : s.rotation.status === "due_soon" || !s.rotationComplete || s.pending ? "amber" : "green";

export function SecretsPanel() {
  const [data, setData] = useState<SecretsOverview | null>(null);
  const [error, setError] = useState<string>();
  const [notice, setNotice] = useState<string>();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [policy, setPolicy] = useState<{ id: string; days: string; description: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => fetchSecrets().then((r) => { if (r.data) { setData(r.data); setError(undefined); } else setError(secretsErrorText(r.error)); }), []);
  useEffect(() => { void load(); }, [load]);

  async function run(body: Record<string, unknown>, after?: () => void) {
    setBusy(true);
    const r = await post(body);
    setBusy(false);
    if (!r.ok) { setError(r.detail ?? secretsErrorText(r.error)); return; }
    setError(undefined);
    const status = r.data?.status;
    setNotice(status === "applied" ? "Applied. Workloads receive the new version on their next deploy or run." : status === "awaiting_approval" ? "Sent for approval. It applies by itself once approved; it's listed under Changes and in Needs you for approvers." : status === "blocked" ? `Refused: ${blockedText(r.data?.blockedReason, r.data?.blockedDetail)}. Nothing changed.` : "Saved.");
    after?.();
    await load();
  }

  if (error && !data) return <div role="alert" className="cockpit-notice mt-6"><p>{error}</p><button type="button" onClick={() => void load()} className="cockpit-btn cockpit-btn-sm">Try again</button></div>;
  if (!data) return <p role="status" className="cockpit-loading mt-6">Loading…</p>;

  const input = "rounded-lg border border-white/10 bg-black/30 px-3 py-2 text-sm text-zinc-100";
  const draftEnv = draft?.environmentId ? data.environments.find((e) => e.id === draft.environmentId) : null;
  const governs = draft ? (draft.environmentId ? draftEnv : data.environments.find((e) => e.tier === "prod") ?? data.environments[0]) : null;

  return (
    <section className="mt-6">
      {!data.enabled && <p role="status" className="mb-4 rounded-lg border border-white/10 p-3 text-sm text-zinc-300">V19 Secrets is switched off on this V19 server (V19_SECRETS=off). Secrets saved under Services keep working without versions or approvals.</p>}
      {error && <div role="alert" className="cockpit-notice mb-4" data-tone="red"><p>{error}</p></div>}
      {notice && <p role="status" className="mb-4 text-sm text-zinc-300">{notice}</p>}

      <dl className="mb-4 grid grid-cols-2 gap-3 text-sm sm:grid-cols-5">
        {[["Secrets", data.counts.secrets], ["Rotation overdue", data.counts.overdue], ["Due within 7 days", data.counts.dueSoon], ["Workloads on an old version", data.counts.staleConsumers], ["Waiting for approval", data.counts.awaitingApproval]].map(([label, n]) => (
          <div key={label as string} className="rounded-xl border border-white/10 px-3 py-2"><dt className="text-xs text-zinc-500">{label}</dt><dd className="mt-0.5 text-lg tabular-nums text-zinc-100">{n}</dd></div>
        ))}
      </dl>
      {data.counts.reused > 0 && <p role="status" className="mb-4 text-sm text-red-300">{data.counts.reused} production secret{data.counts.reused === 1 ? " has" : "s have"} the same value as a non-production environment. Anyone who can read that environment&apos;s workloads can read production&apos;s. Set a new production value.</p>}

      {data.canManage && data.enabled && !draft && <button type="button" className="cockpit-btn cockpit-btn-primary mb-4" onClick={() => setDraft({ mode: "set", name: "", environmentId: data.environments.find((e) => e.tier === "prod")?.id ?? "", value: "", rollbackToVersion: null, reason: "" })}>New secret</button>}

      {draft && (
        <form autoComplete="off" className="cockpit-card mb-4 grid gap-3 sm:grid-cols-2" onSubmit={(e) => {
          e.preventDefault();
          void run({ action: "request", change: draft.mode, name: draft.name, environmentId: draft.environmentId, ...(draft.mode === "set" ? { value: draft.value } : {}), ...(draft.mode === "rollback" ? { rollbackToVersion: draft.rollbackToVersion } : {}), reason: draft.reason }, () => setDraft(null));
        }}>
          <p className="text-sm font-medium sm:col-span-2">{draft.mode === "set" ? (data.secrets.some((s) => s.name === draft.name && s.environmentId === draft.environmentId) ? `New value for ${draft.name}` : "New secret") : draft.mode === "rollback" ? `Restore ${draft.name} to version ${draft.rollbackToVersion}` : `Delete ${draft.name}`}</p>
          <label className="text-xs text-zinc-400">Name<input className={`${input} mt-1 w-full font-mono`} value={draft.name} readOnly={draft.mode !== "set"} onChange={(e) => setDraft({ ...draft, name: e.target.value.toLowerCase() })} maxLength={63} pattern="[a-z0-9][a-z0-9._\-]{0,62}" placeholder="db_password" required /></label>
          <label className="text-xs text-zinc-400">Environment<select className={`${input} mt-1 w-full`} value={draft.environmentId} disabled={draft.mode !== "set"} onChange={(e) => setDraft({ ...draft, environmentId: e.target.value })}>
            <option value="">Every environment</option>{data.environments.map((e) => <option key={e.id} value={e.id}>{e.name}{e.tier === "prod" ? " (production)" : ""}</option>)}
          </select></label>
          {draft.mode === "set" && <label className="text-xs text-zinc-400 sm:col-span-2">Value (shown to nobody after this, not even you)<textarea className={`${input} mt-1 min-h-16 w-full font-mono`} value={draft.value} onChange={(e) => setDraft({ ...draft, value: e.target.value })} spellCheck={false} autoComplete="off" minLength={4} required /></label>}
          <label className="text-xs text-zinc-400 sm:col-span-2">Why (approvers and the audit log see this, never the value)<input className={`${input} mt-1 w-full`} value={draft.reason} onChange={(e) => setDraft({ ...draft, reason: e.target.value })} minLength={10} required placeholder={draft.mode === "rollback" ? "New password broke checkout logins, INC-41" : "Quarterly rotation of the database password"} /></label>
          <p className="text-xs text-zinc-500 sm:col-span-2">{governs ? <>Goes through {governs.name}&apos;s freezes, change window and approval rule{governs.tier === "prod" ? ", and always needs one other person in production" : ""}{draft.environmentId ? "" : " (a secret shared by every environment follows the strictest one)"}. It appears in Changes like a deployment.</> : "This workspace has no environments yet, so the change applies at once and is audited."}{draft.mode === "set" ? " The value waits encrypted until then; if it's refused, it's discarded." : ""}</p>
          <div className="flex justify-end gap-2 sm:col-span-2"><button type="button" className="cockpit-btn" onClick={() => setDraft(null)}>Cancel</button><button type="submit" disabled={busy} className="cockpit-btn cockpit-btn-primary">{draft.mode === "delete" ? "Request delete" : "Request change"}</button></div>
        </form>
      )}

      {data.secrets.length === 0 ? (
        <div className="cockpit-empty"><p className="cockpit-empty-title">No V19 secrets yet</p><p className="cockpit-empty-text">Save a secret once, point a variable at it as secret://v19/&lt;name&gt;, and every deployment, hosting app, batch flow and test job that receives it is recorded with the exact version it got. Already on Vault, AWS Secrets Manager or another manager? Keep it: variables can point at those too.</p></div>
      ) : (
        <ul className="space-y-3">
          {data.secrets.map((s) => (
            <li key={s.id} className="rounded-xl border border-white/10 p-4">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <span className="font-mono text-sm text-zinc-100"><i aria-hidden="true" className="cockpit-state-dot" data-tone={tone(s)} data-tip={toneTip(s)} />{s.reference}</span>
                <span className="text-xs text-zinc-400">{s.scope}{s.tier === "prod" ? " · production" : ""} · version {s.version}{s.fingerprint ? <> · <span title="A keyed fingerprint: it tells versions apart and never reveals the value">{s.fingerprint}</span></> : ""}</span>
              </div>
              {s.description && <p className="mt-1 text-xs text-zinc-400">{s.description}</p>}
              <p className="mt-1 text-xs text-zinc-400">Set {formatWhen(s.updatedAt)} · {s.lastReadAt ? `last read ${formatWhen(s.lastReadAt)}` : "not read yet"} · {rotationLabel(s.rotation)}{s.rotateEveryDays ? ` (every ${s.rotateEveryDays} days)` : ""}</p>
              {s.reusedInNonProduction && <p className="mt-1 text-xs text-red-300">Same value as a non-production environment.</p>}
              {s.pending && <p className="mt-1 text-xs text-zinc-300">{requestActionLabel(s.pending.action, s.pending.rollbackToVersion)}: {requestStatusLabel(s.pending.status)}{s.pending.governedBy ? ` under ${s.pending.governedBy}'s rules` : ""}{s.pending.blockedDetail ? ` · ${s.pending.blockedDetail}` : ""} · {s.pending.reason}</p>}

              {s.consumers.length > 0 && (
                <div className="mt-3">
                  <p className="text-xs text-zinc-500">{s.rotationComplete ? "Every workload seen in the last 30 days runs the current version." : "Rotation isn't finished: these still run an older version until they redeploy or run again."}</p>
                  <ul className="mt-1 grid gap-1 text-xs sm:grid-cols-2">
                    {s.consumers.map((c) => <li key={`${c.kind}:${c.key}`} className={c.current ? "text-zinc-400" : "text-zinc-100"}>{consumerKindLabel(c.kind)} · {c.label} · v{c.version}{c.current ? "" : " (old)"} · {formatWhen(c.lastUsedAt)}</li>)}
                  </ul>
                </div>
              )}

              {data.canManage && data.enabled && (
                <div className="mt-3 flex flex-wrap gap-2">
                  {s.pending ? <button type="button" disabled={busy} className="cockpit-btn cockpit-btn-sm" onClick={() => void run({ action: "cancel", requestId: s.pending!.id })}>Cancel request</button> : <>
                    <button type="button" className="cockpit-btn cockpit-btn-sm" onClick={() => setDraft({ mode: "set", name: s.name, environmentId: s.environmentId, value: "", rollbackToVersion: null, reason: "" })}>Rotate…</button>
                    <button type="button" className="cockpit-btn cockpit-btn-sm" onClick={() => setDraft({ mode: "delete", name: s.name, environmentId: s.environmentId, value: "", rollbackToVersion: null, reason: "" })}>Delete…</button>
                  </>}
                  <button type="button" className="cockpit-btn cockpit-btn-sm" onClick={() => setPolicy({ id: s.id, days: s.rotateEveryDays ? String(s.rotateEveryDays) : "", description: s.description })}>Rotation reminder…</button>
                </div>
              )}
              {policy?.id === s.id && (
                <form className="mt-3 grid gap-3 rounded-lg border border-white/10 p-3 sm:grid-cols-3" onSubmit={(e) => { e.preventDefault(); void run({ action: "policy", id: s.id, rotateEveryDays: policy.days ? Number(policy.days) : null, description: policy.description }, () => setPolicy(null)); }}>
                  <label className="text-xs text-zinc-400">Remind every (days)<input type="number" min={1} max={730} className={`${input} mt-1 w-full`} value={policy.days} onChange={(e) => setPolicy({ ...policy, days: e.target.value })} placeholder="90" /></label>
                  <label className="text-xs text-zinc-400 sm:col-span-2">What it&apos;s for<input className={`${input} mt-1 w-full`} value={policy.description} onChange={(e) => setPolicy({ ...policy, description: e.target.value })} maxLength={300} placeholder="Checkout database, read-write user" /></label>
                  <p className="text-xs text-zinc-500 sm:col-span-2">Owners and admins get one email when it&apos;s due. Leave days empty for no reminder.</p>
                  <div className="flex justify-end gap-2"><button type="button" className="cockpit-btn" onClick={() => setPolicy(null)}>Cancel</button><button type="submit" disabled={busy} className="cockpit-btn cockpit-btn-primary">Save</button></div>
                </form>
              )}

              {s.versions.length > 0 && (
                <details className="mt-3 text-xs text-zinc-400">
                  <summary className="cursor-pointer">Versions</summary>
                  <ul className="mt-2 space-y-1">
                    {s.versions.map((v) => (
                      <li key={v.version} className="flex flex-wrap items-center gap-2">
                        <span>v{v.version}{v.current ? " (current)" : ""} · {v.fingerprint} · {v.source === "rollback" ? "restored" : "set"} {formatWhen(v.createdAt)}{v.changeId ? <> · <a className="underline underline-offset-2" href="/control/changes" title={`Governed change ${v.changeId}`}>in Changes</a></> : ""}{!v.current && !v.restorable ? " · value no longer kept" : ""}</span>
                        {v.restorable && data.canManage && data.enabled && !s.pending && <button type="button" className="cockpit-btn cockpit-btn-sm" onClick={() => setDraft({ mode: "rollback", name: s.name, environmentId: s.environmentId, value: "", rollbackToVersion: v.version, reason: "" })}>Restore…</button>}
                      </li>
                    ))}
                  </ul>
                </details>
              )}
            </li>
          ))}
        </ul>
      )}

      {data.requests.some((r) => r.status !== "awaiting_approval") && (
        <details className="mt-4 text-xs text-zinc-400">
          <summary className="cursor-pointer">Recent secret changes</summary>
          <ul className="mt-2 space-y-1">
            {data.requests.filter((r) => r.status !== "awaiting_approval").map((r) => (
              <li key={r.id}>{formatWhen(r.createdAt)} · {r.name} ({r.scope}) · {requestActionLabel(r.action, r.rollbackToVersion)} · {requestStatusLabel(r.status)}{r.appliedVersion ? ` as v${r.appliedVersion}` : ""}{r.status === "blocked" ? ` (${blockedText(r.blockedReason, r.blockedDetail)})` : ""} · {r.reason}</li>
            ))}
          </ul>
        </details>
      )}
      <p className="mt-6 text-xs text-zinc-500">Replaced values can be restored for {data.limits.rollbackDays} days; after that only their fingerprint is kept. Workloads count as using a secret for {data.limits.lookbackDays} days after their last read.</p>
    </section>
  );
}
