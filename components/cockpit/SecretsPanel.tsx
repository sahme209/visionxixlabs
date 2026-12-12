"use client";
import { useCallback, useEffect, useMemo, useState } from "react";
import type { SecretsOverview } from "@/lib/secrets/secretsViews";
import { attentionItems, freshnessLabel, latestBlocked, orderSecrets, versionRail, type AttentionItem } from "@/lib/secrets/secretsAttention";
import { blockedText, consumerKindLabel, formatWhen, requestActionLabel, requestStatusLabel, rotationLabel, secretsErrorText } from "@/lib/secrets/secretsPresentation";

/**
 * V19 Secrets in the cockpit: set up and change secrets (owners and admins), see versions, rotation and which
 * workloads still run an older version. Values are typed here once and never shown again.
 */

type Draft = { mode: "set" | "rollback" | "delete"; name: string; environmentId: string; value: string; rollbackToVersion: number | null; reason: string; anchor: string };

const REFRESH_MS = 30_000;

async function post(body: Record<string, unknown>): Promise<{ ok: boolean; error?: string; detail?: string; data?: { status?: string; blockedReason?: string | null; blockedDetail?: string | null } }> {
  const res = await fetch("/api/control/secrets", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).catch(() => null);
  return (res ? await res.json().catch(() => null) : null) ?? { ok: false, error: "network" };
}

async function fetchSecrets(): Promise<{ data: SecretsOverview | null; error?: string }> {
  const res = await fetch("/api/control/secrets", { cache: "no-store" }).catch(() => null);
  const body = res ? await res.json().catch(() => null) as { ok?: boolean; data?: SecretsOverview; error?: string } | null : null;
  return body?.ok && body.data ? { data: body.data } : { data: null, error: body?.error };
}


export function SecretsPanel() {
  const [data, setData] = useState<SecretsOverview | null>(null);
  const [error, setError] = useState<string>();
  const [notice, setNotice] = useState<string>();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [leak, setLeak] = useState<{ id: string; note: string } | null>(null);
  const [policy, setPolicy] = useState<{ id: string; days: string; description: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [loadedAt, setLoadedAt] = useState<number | null>(null);
  const [now, setNow] = useState(() => Date.now());
  /** Where the last result is shown: next to the control that caused it, where the eye already is. */
  const [noticeAt, setNoticeAt] = useState<string>("top");

  const load = useCallback(() => fetchSecrets().then((r) => { if (r.data) { setData(r.data); setError(undefined); setLoadedAt(Date.now()); } else setError(secretsErrorText(r.error)); }), []);
  useEffect(() => {
    void load();
    const refresh = window.setInterval(() => { if (document.visibilityState === "visible") void load(); }, REFRESH_MS);
    const tick = window.setInterval(() => setNow(Date.now()), 5_000);
    return () => { window.clearInterval(refresh); window.clearInterval(tick); };
  }, [load]);

  async function run(body: Record<string, unknown>, after?: () => void, anchor = "top") {
    setBusy(true);
    setNoticeAt(anchor);
    setNotice(undefined);
    const r = await post(body);
    setBusy(false);
    if (!r.ok) { setError(r.detail ?? secretsErrorText(r.error)); return; }
    setError(undefined);
    const status = r.data?.status;
    setNotice(status === "applied" ? "Applied. Workloads receive the new version on their next deploy or run." : status === "awaiting_approval" ? "Sent for approval. It applies by itself once approved; it's listed under Changes and in Needs you for approvers." : status === "blocked" ? `Refused: ${blockedText(r.data?.blockedReason, r.data?.blockedDetail)}. Nothing changed.` : body.action === "leak" ? (body.clear ? "Leak mark taken back." : "Marked as leaked. Set a new value next.") : "Saved.");
    after?.();
    await load();
  }

  const blocked = useMemo(() => latestBlocked(data?.requests ?? [], loadedAt ?? 0, blockedText), [data, loadedAt]);
  const items = useMemo(() => attentionItems(data?.secrets ?? [], blocked), [data, blocked]);
  const ordered = useMemo(() => orderSecrets(data?.secrets ?? [], items), [data, items]);

  if (error && !data) return <div role="alert" className="cockpit-notice mt-6"><p>{error}</p><button type="button" onClick={() => void load()} className="cockpit-btn cockpit-btn-sm">Try again</button></div>;
  if (!data) return <p role="status" className="cockpit-loading mt-6">Loading…</p>;

  const input = "rounded-lg border border-white/10 bg-black/30 px-3 py-2 text-sm text-zinc-100";
  const manage = data.canManage && data.enabled;
  const draftEnv = draft?.environmentId ? data.environments.find((e) => e.id === draft.environmentId) : null;
  const governs = draft ? (draft.environmentId ? draftEnv : data.environments.find((e) => e.tier === "prod") ?? data.environments[0]) : null;
  const startDraft = (mode: Draft["mode"], s: { name: string; environmentId: string }, anchor: string, rollbackToVersion: number | null = null) => {
    setPolicy(null);
    setLeak(null);
    setDraft({ mode, name: s.name, environmentId: s.environmentId, value: "", rollbackToVersion, reason: "", anchor });
  };
  const noticeHere = (anchor: string) => notice && noticeAt === anchor ? <p role="status" className="mt-2 text-sm text-zinc-200">{notice}</p> : null;

  const draftForm = (anchor: string) => draft && draft.anchor === anchor ? (
    <form autoComplete="off" className="cockpit-card mt-3 grid gap-3 sm:grid-cols-2" onSubmit={(e) => {
      e.preventDefault();
      void run({ action: "request", change: draft.mode, name: draft.name, environmentId: draft.environmentId, ...(draft.mode === "set" ? { value: draft.value } : {}), ...(draft.mode === "rollback" ? { rollbackToVersion: draft.rollbackToVersion } : {}), reason: draft.reason }, () => setDraft(null), anchor);
    }}>
      <p className="text-sm font-medium sm:col-span-2">{draft.mode === "set" ? (data.secrets.some((s) => s.name === draft.name && s.environmentId === draft.environmentId) ? `New value for ${draft.name}` : "New secret") : draft.mode === "rollback" ? `Restore ${draft.name} to version ${draft.rollbackToVersion}` : `Delete ${draft.name}`}</p>
      {anchor === "new" && <>
        <label className="text-xs text-zinc-400">Name<input className={`${input} mt-1 w-full font-mono`} value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value.toLowerCase() })} maxLength={63} pattern="[a-z0-9][a-z0-9._\-]{0,62}" placeholder="db_password" required autoFocus /></label>
        <label className="text-xs text-zinc-400">Environment<select className={`${input} mt-1 w-full`} value={draft.environmentId} onChange={(e) => setDraft({ ...draft, environmentId: e.target.value })}>
          <option value="">Every environment</option>{data.environments.map((e) => <option key={e.id} value={e.id}>{e.name}{e.tier === "prod" ? " (production)" : ""}</option>)}
        </select></label>
      </>}
      {draft.mode === "set" && <label className="text-xs text-zinc-400 sm:col-span-2">Value (shown to nobody after this, not even you)<textarea className={`${input} mt-1 min-h-16 w-full font-mono`} value={draft.value} onChange={(e) => setDraft({ ...draft, value: e.target.value })} spellCheck={false} autoComplete="off" minLength={4} required autoFocus={anchor !== "new"} /></label>}
      <label className="text-xs text-zinc-400 sm:col-span-2">Why (approvers and the audit log see this, never the value)<input className={`${input} mt-1 w-full`} value={draft.reason} onChange={(e) => setDraft({ ...draft, reason: e.target.value })} minLength={10} required autoFocus={draft.mode !== "set"} placeholder={draft.mode === "rollback" ? "New password broke checkout logins, INC-41" : "Quarterly rotation of the database password"} /></label>
      <p className="text-xs text-zinc-500 sm:col-span-2">{governs ? <>Goes through {governs.name}&apos;s freezes, change window and approval rule{governs.tier === "prod" ? ", and always needs one other person in production" : ""}{draft.environmentId ? "" : " (a secret shared by every environment follows the strictest one)"}. It appears in Changes like a deployment.</> : "This workspace has no environments yet, so the change applies at once and is audited."}{draft.mode === "set" ? " The value waits encrypted until then; if it's refused, it's discarded." : ""}</p>
      <div className="flex justify-end gap-2 sm:col-span-2"><button type="button" className="cockpit-btn" onClick={() => setDraft(null)}>Cancel</button><button type="submit" disabled={busy} className="cockpit-btn cockpit-btn-primary">{busy ? "Sending…" : draft.mode === "delete" ? "Request delete" : draft.mode === "rollback" ? "Request restore" : "Request change"}</button></div>
    </form>
  ) : null;

  const nextStep = (item: AttentionItem) => {
    const s = data.secrets.find((x) => x.id === item.secretId);
    if (item.next.kind === "rotate") return manage && s ? <button type="button" className="cockpit-btn cockpit-btn-primary cockpit-btn-sm" onClick={() => startDraft("set", s, `attention:${s.id}`)}>{item.kind === "reused" ? "Set a production value" : "Rotate now"}</button> : null;
    if (item.next.kind === "delete") return manage && s ? <button type="button" className="cockpit-btn cockpit-btn-sm" onClick={() => startDraft("delete", s, `attention:${s.id}`)}>Delete…</button> : null;
    if (item.next.kind === "open") return <a className="cockpit-btn cockpit-btn-sm" href={item.next.href}>{item.next.label}</a>;
    return null;
  };

  return (
    <section className="mt-6">
      {!data.enabled && <p role="status" className="mb-4 rounded-lg border border-white/10 p-3 text-sm text-zinc-300">V19 Secrets is switched off on this V19 server (V19_SECRETS=off). Secrets saved under Services keep working without versions or approvals.</p>}
      {error && <div role="alert" className="cockpit-notice mb-4" data-tone="red"><p>{error}</p></div>}

      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-zinc-400">
          {data.counts.secrets} secret{data.counts.secrets === 1 ? "" : "s"}{data.counts.awaitingApproval ? ` · ${data.counts.awaitingApproval} waiting for approval` : ""}
          <span className="ml-2 text-xs text-zinc-500" aria-live="polite">{freshnessLabel(loadedAt, now)}</span>
        </p>
        <div className="flex gap-2">
          <button type="button" className="cockpit-btn cockpit-btn-sm" onClick={() => void load()}>Refresh</button>
          {manage && <button type="button" className="cockpit-btn cockpit-btn-primary" onClick={() => setDraft({ mode: "set", name: "", environmentId: data.environments.find((e) => e.tier === "prod")?.id ?? "", value: "", rollbackToVersion: null, reason: "", anchor: "new" })}>New secret</button>}
        </div>
      </div>
      {draftForm("new")}
      {noticeHere("new")}
      {noticeHere("top")}

      {data.secrets.length > 0 && (
        <section aria-labelledby="secrets-needs-you" className="mb-6">
          <h2 id="secrets-needs-you" className="mb-2 text-sm font-medium text-zinc-100">{items.length ? `Needs you (${items.length})` : "Needs you"}</h2>
          {items.length === 0 ? (
            <p className="rounded-xl border border-white/10 px-4 py-3 text-sm text-zinc-400"><i aria-hidden="true" className="mr-2 inline-block size-1.5 rounded-full bg-emerald-400 align-middle" />Nothing needs you. Every workload seen in the last {data.limits.lookbackDays} days runs the current version, and no rotation is due this week.</p>
          ) : (
            <ol className="divide-y divide-white/[0.07] rounded-xl border border-white/10">
              {items.map((item) => (
                <li key={`${item.secretId}:${item.kind}`} className="px-4 py-3">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-sm text-zinc-100"><i aria-hidden="true" className={`mr-2 inline-block size-1.5 rounded-full align-middle ${item.severity === "urgent" ? "bg-red-400" : "bg-sky-300"}`} /><span className="sr-only">{item.severity === "urgent" ? "Urgent: " : "Soon: "}</span>{item.title}</p>
                      <p className="mt-0.5 text-xs text-zinc-400"><span className="font-mono text-zinc-300">{item.name}</span> · {item.scope}{item.detail ? ` · ${item.detail}` : ""}</p>
                    </div>
                    {nextStep(item)}
                  </div>
                  {draftForm(`attention:${item.secretId}`)}
                  {noticeHere(`attention:${item.secretId}`)}
                </li>
              ))}
            </ol>
          )}
        </section>
      )}

      {data.secrets.length === 0 ? (
        <div className="cockpit-empty"><p className="cockpit-empty-title">No V19 secrets yet</p><p className="cockpit-empty-text">Save a secret once, point a variable at it as secret://v19/&lt;name&gt;, and every deployment, hosting app, batch flow and test job that receives it is recorded with the exact version it got. Already on Vault, AWS Secrets Manager or another manager? Keep it: variables can point at those too.</p></div>
      ) : (
        <ul className="space-y-3" aria-label="All secrets">
          {ordered.map((s) => {
            const rail = versionRail(s);
            const anchor = `card:${s.id}`;
            return (
              <li key={s.id} className="rounded-xl border border-white/10 p-4">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <span className="font-mono text-sm text-zinc-100">{s.reference}</span>
                  <span className="text-xs text-zinc-400">{s.scope}{s.tier === "prod" ? " · production" : ""} · {rotationLabel(s.rotation)}{s.lastReadAt ? ` · last read ${formatWhen(s.lastReadAt)}` : " · not read yet"}</span>
                </div>
                {s.description && <p className="mt-1 text-xs text-zinc-400">{s.description}</p>}
                {s.pending && <p className="mt-1 text-xs text-zinc-300">{requestActionLabel(s.pending.action, s.pending.rollbackToVersion)}: {requestStatusLabel(s.pending.status)}{s.pending.governedBy ? ` under ${s.pending.governedBy}'s rules` : ""}{s.pending.blockedDetail ? ` · ${s.pending.blockedDetail}` : ""} · {s.pending.reason}</p>}

                <ol className="mt-3 flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-start sm:gap-x-2 sm:gap-y-3" aria-label={`Versions of ${s.name} and the workloads running each`}>
                  {rail.map((stop, n) => (
                    <li key={stop.version} className="flex items-start gap-2">
                      {n > 0 && <span aria-hidden="true" className="mt-3 hidden h-px w-6 bg-white/15 sm:block" />}
                      <div className={`min-w-0 flex-1 break-words rounded-[6px] border px-2.5 py-1.5 sm:min-w-28 sm:max-w-64 sm:flex-none ${stop.leaked ? "border-red-400/40" : stop.current ? "border-emerald-400/40 bg-emerald-400/[0.06]" : "border-white/10"}`}>
                        <p className="text-xs text-zinc-100">v{stop.version}{stop.current ? " · current" : ""}{stop.leaked ? <span className="text-red-300"> · leaked</span> : null}</p>
                        <p className="text-[12px] text-zinc-500" title="A keyed fingerprint: it tells versions apart and never reveals the value">{stop.fingerprint || "fingerprint not kept"}{!stop.current && !stop.valueKept && !stop.leaked ? " · value gone" : ""}</p>
                        {stop.consumers.length > 0 && <ul className="mt-1 space-y-0.5">{stop.consumers.map((c) => <li key={`${c.kind}:${c.key}`} className={`text-[12px] ${stop.current ? "text-zinc-400" : "text-zinc-100"}`}>{consumerKindLabel(c.kind)} {c.label}{stop.current ? "" : " · still here"}</li>)}</ul>}
                        {manage && !stop.current && stop.valueKept && !s.pending && <button type="button" className="mt-1 text-[12px] text-zinc-400 underline underline-offset-2 hover:text-zinc-100" onClick={() => startDraft("rollback", s, anchor, stop.version)}>Restore…</button>}
                      </div>
                    </li>
                  ))}
                </ol>
                <p className="mt-2 text-xs text-zinc-500">{s.consumers.length === 0 ? `No workload has received it in the last ${data.limits.lookbackDays} days.` : s.rotationComplete ? "Every workload runs the current version." : "Rotation isn't finished: workloads under an older version get the current one when they redeploy or run again."}</p>

                {manage && (
                  <div className="mt-3 flex flex-wrap gap-2">
                    {s.pending ? <button type="button" disabled={busy} className="cockpit-btn cockpit-btn-sm" onClick={() => void run({ action: "cancel", requestId: s.pending!.id }, undefined, anchor)}>Cancel request</button> : <>
                      <button type="button" className="cockpit-btn cockpit-btn-sm" onClick={() => startDraft("set", s, anchor)}>Rotate…</button>
                      <button type="button" className="cockpit-btn cockpit-btn-sm" onClick={() => startDraft("delete", s, anchor)}>Delete…</button>
                    </>}
                    {s.leak
                      ? <button type="button" disabled={busy} className="cockpit-btn cockpit-btn-sm" onClick={() => void run({ action: "leak", id: s.id, clear: true }, undefined, anchor)}>Take back the leak mark</button>
                      : <button type="button" className="cockpit-btn cockpit-btn-sm" onClick={() => { setDraft(null); setPolicy(null); setLeak({ id: s.id, note: "" }); }}>Mark as leaked…</button>}
                    <button type="button" className="cockpit-btn cockpit-btn-sm" onClick={() => { setDraft(null); setLeak(null); setPolicy({ id: s.id, days: s.rotateEveryDays ? String(s.rotateEveryDays) : "", description: s.description }); }}>Rotation reminder…</button>
                  </div>
                )}
                {draftForm(anchor)}
                {s.leak && <p className="mt-2 text-xs text-zinc-300">Marked as leaked {formatWhen(s.leak.at)}{s.leak.note ? `: ${s.leak.note}` : ""}. {s.leak.status === "live" ? "The leaked value is still the current one." : s.leak.status === "running" ? "A new value is set, but workloads still run the leaked one." : "A new value is set and no workload seen in the last 30 days runs the leaked one. V19 can't revoke it where it was issued: do that there."} Leaked versions can&apos;t be restored.</p>}
                {leak?.id === s.id && (
                  <form className="mt-3 grid gap-3 rounded-lg border border-white/10 p-3" onSubmit={(e) => { e.preventDefault(); void run({ action: "leak", id: s.id, note: leak.note }, () => setLeak(null), anchor); }}>
                    <label className="text-xs text-zinc-400">What happened (kept in the audit log, never the value)<input className={`${input} mt-1 w-full`} value={leak.note} onChange={(e) => setLeak({ ...leak, note: e.target.value })} minLength={10} maxLength={300} required autoFocus placeholder="Pasted into a public issue, INC-52" /></label>
                    <p className="text-xs text-zinc-500">Takes effect at once, with no approval, because it changes no value. Version {s.version} and earlier can no longer be restored, and this secret leads Needs you until a new value is set and every workload has moved to it. V19 doesn&apos;t revoke the value where it was issued.</p>
                    <div className="flex justify-end gap-2"><button type="button" className="cockpit-btn" onClick={() => setLeak(null)}>Cancel</button><button type="submit" disabled={busy} className="cockpit-btn cockpit-btn-primary">{busy ? "Saving…" : "Mark as leaked"}</button></div>
                  </form>
                )}
                {policy?.id === s.id && (
                  <form className="mt-3 grid gap-3 rounded-lg border border-white/10 p-3 sm:grid-cols-3" onSubmit={(e) => { e.preventDefault(); void run({ action: "policy", id: s.id, rotateEveryDays: policy.days ? Number(policy.days) : null, description: policy.description }, () => setPolicy(null), anchor); }}>
                    <label className="text-xs text-zinc-400">Remind every (days)<input type="number" min={1} max={730} className={`${input} mt-1 w-full`} value={policy.days} onChange={(e) => setPolicy({ ...policy, days: e.target.value })} placeholder="90" autoFocus /></label>
                    <label className="text-xs text-zinc-400 sm:col-span-2">What it&apos;s for<input className={`${input} mt-1 w-full`} value={policy.description} onChange={(e) => setPolicy({ ...policy, description: e.target.value })} maxLength={300} placeholder="Checkout database, read-write user" /></label>
                    <p className="text-xs text-zinc-500 sm:col-span-2">Owners and admins get one email when it&apos;s due. Leave days empty for no reminder.</p>
                    <div className="flex justify-end gap-2"><button type="button" className="cockpit-btn" onClick={() => setPolicy(null)}>Cancel</button><button type="submit" disabled={busy} className="cockpit-btn cockpit-btn-primary">{busy ? "Saving…" : "Save"}</button></div>
                  </form>
                )}
                {noticeHere(anchor)}
              </li>
            );
          })}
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
