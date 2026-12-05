"use client";
import { useRouter } from "next/navigation";
import { useState } from "react";

export interface OutageFallbackRuleRow { ruleId: string; repositories: string[]; environments: string[]; waitMinutes: number; issuedAt: string; expiresAt: string; issuedBy: string; state: "active" | "expired" | "revoked" }

const ENVIRONMENTS = [["production", "Production"], ["staging", "Staging"], ["development", "Development"]] as const;
const ERRORS: Record<string, string> = {
  owner_required: "Only a workspace owner can change the outage fallback.",
  repositories_required: "Name at least one repository, as owner/name.",
  invalid_repository: "Repositories must look like owner/name.",
  too_many_repositories: "A rule covers up to 50 repositories.",
  environments_required: "Choose at least one environment.",
  invalid_wait_minutes: "The wait must be between 5 and 240 minutes.",
  invalid_valid_days: "A rule lasts between 1 and 90 days.",
  signing_unavailable: "V19 can't sign rules right now (its signing key isn't set). Nothing was turned on.",
  audit_unavailable: "The audit log couldn't record this, so nothing was changed. Try again.",
};

/**
 * Owner-set rule for what protected releases do when V19 can't be reached. Off unless an owner issues a rule.
 * The signed rule is shown once, to be stored as a CI secret beside V19's public key.
 */
export function OutageFallbackPanel({ organizationId, isOwner, rules, trustedKey, awaitingReview }: { organizationId: string; isOwner: boolean; rules: OutageFallbackRuleRow[] | null; trustedKey: string | null; awaitingReview: number }) {
  const router = useRouter();
  const [repos, setRepos] = useState(""); const [envs, setEnvs] = useState<string[]>(["production"]);
  const [wait, setWait] = useState(30); const [days, setDays] = useState(90);
  const [busy, setBusy] = useState(false); const [error, setError] = useState<string | null>(null);
  const [issued, setIssued] = useState<{ signedRule: string; trustedKey: string; expiresAt: string } | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const active = (rules ?? []).filter((r) => r.state === "active");

  async function post(body: Record<string, unknown>) {
    setBusy(true); setError(null);
    try {
      const res = await fetch("/api/control/outage-fallback", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ organizationId, ...body }) });
      const out = await res.json().catch(() => ({}));
      if (!res.ok || !out.ok) { setError(ERRORS[out.error] ?? "That didn't save. Refresh and try again."); return null; }
      return out;
    } finally { setBusy(false); }
  }
  async function issue() {
    const out = await post({ action: "issue", repositories: repos, environments: envs, waitMinutes: wait, validDays: days });
    if (out) { setIssued({ signedRule: out.signedRule, trustedKey: out.trustedKey, expiresAt: out.expiresAt }); router.refresh(); }
  }
  async function revoke(ruleId: string) { if (await post({ action: "revoke", ruleId })) router.refresh(); }
  async function copy(label: string, value: string) { try { await navigator.clipboard.writeText(value); setCopied(label); } catch { setCopied(null); } }

  return (
    <section aria-labelledby="outage-fallback-heading" className="mt-6 rounded-xl border border-white/8 bg-white/2 p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="outage-fallback-heading" className="text-base font-medium text-zinc-100">If V19 can&apos;t be reached</h2>
        <span className="text-xs text-zinc-400">{active.length ? `Fallback on for ${active.length} rule${active.length === 1 ? "" : "s"}` : "Fallback off"}{awaitingReview ? ` · ${awaitingReview} emergency change${awaitingReview === 1 ? "" : "s"} to review below` : ""}</span>
      </div>
      <p className="mt-2 text-sm leading-6 text-zinc-400">With no rule, a protected job stops when its V19 gate can&apos;t reach V19, and nothing changes. With a rule, the job goes ahead after V19 has been unreachable for the wait you choose, and is recorded as an emergency change that an owner or admin reviews afterwards. It stays an exception in the regulator pack until then. A V19 that answers, even with &ldquo;still waiting&rdquo;, never counts as down. <a href="/docs/break-glass" className="text-zinc-200 underline underline-offset-2">Break-glass runbook</a></p>
      {rules === null ? <p role="status" className="mt-3 text-sm text-zinc-400">Rules couldn&apos;t be read right now.</p>
        : rules.length > 0 && <ul aria-label="Outage fallback rules" className="mt-3 space-y-2">{rules.map((r) => (
          <li key={r.ruleId} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-white/8 p-3 text-sm">
            <span className="min-w-0 text-zinc-300 [overflow-wrap:anywhere]"><span className="text-zinc-100">{r.environments.join(", ")}</span> in {r.repositories.join(", ")} · after {r.waitMinutes} min · until {r.expiresAt.slice(0, 10)} · by {r.issuedBy}</span>
            <span className="flex items-center gap-2 text-xs">
              <span className={r.state === "active" ? "text-emerald-300" : "text-zinc-500"}>{r.state === "active" ? "Active" : r.state === "revoked" ? "Revoked" : "Expired"}</span>
              {isOwner && r.state === "active" && <button type="button" disabled={busy} onClick={() => void revoke(r.ruleId)} className="rounded-lg border border-white/15 px-2.5 py-1 text-zinc-200 disabled:opacity-50">Revoke</button>}
            </span>
          </li>))}</ul>}
      {issued ? (
        <div className="mt-4 rounded-lg border border-white/10 p-3 text-sm">
          <p className="text-zinc-100">Fallback rule issued, valid until {issued.expiresAt.slice(0, 10)}. Store these two values as CI secrets for the repositories it covers. The rule is shown only now.</p>
          {([["V19_OUTAGE_FALLBACK", issued.signedRule], ["V19_TRUSTED_KEY", issued.trustedKey]] as const).map(([name, value]) => (
            <div key={name} className="mt-3">
              <div className="flex items-center justify-between gap-2"><code className="text-xs text-zinc-200">{name}</code><button type="button" onClick={() => void copy(name, value)} className="rounded-lg border border-white/15 px-2.5 py-1 text-xs text-zinc-200">{copied === name ? "Copied" : "Copy"}</button></div>
              <pre className="mt-1 max-h-24 overflow-auto whitespace-pre-wrap break-all rounded-md bg-black/30 p-2 text-[11px] leading-4 text-zinc-400">{value}</pre>
            </div>))}
          <p className="mt-3 text-xs text-zinc-400">Pass both to the gate step&apos;s environment, beside V19_API_KEY. Revoking here flags any later use; delete the secret too.</p>
        </div>
      ) : isOwner ? (
        <form className="mt-4 grid gap-3 text-sm md:grid-cols-2" onSubmit={(e) => { e.preventDefault(); void issue(); }}>
          <label className="md:col-span-2"><span className="text-zinc-300">Repositories (owner/name, one per line)</span>
            <textarea value={repos} onChange={(e) => setRepos(e.target.value)} rows={2} required className="mt-1 w-full rounded-lg border border-white/10 bg-black/30 px-3 py-1.5 font-mono text-sm" placeholder="acme/payments-api" /></label>
          <fieldset><legend className="text-zinc-300">Environments</legend>
            <div className="mt-1 flex flex-wrap gap-3">{ENVIRONMENTS.map(([id, label]) => (
              <label key={id} className="inline-flex items-center gap-1.5 text-zinc-300"><input type="checkbox" checked={envs.includes(id)} onChange={(e) => setEnvs(e.target.checked ? [...envs, id] : envs.filter((x) => x !== id))} />{label}</label>))}</div></fieldset>
          <div className="flex gap-3">
            <label><span className="text-zinc-300">Wait (minutes)</span><input type="number" min={5} max={240} value={wait} onChange={(e) => setWait(Number(e.target.value))} className="mt-1 w-24 rounded-lg border border-white/10 bg-black/30 px-3 py-1.5" /></label>
            <label><span className="text-zinc-300">Valid for (days)</span><input type="number" min={1} max={90} value={days} onChange={(e) => setDays(Number(e.target.value))} className="mt-1 w-24 rounded-lg border border-white/10 bg-black/30 px-3 py-1.5" /></label>
          </div>
          <div className="md:col-span-2"><button type="submit" disabled={busy} className="rounded-lg bg-zinc-100 px-3.5 py-1.5 text-sm font-medium text-zinc-950 disabled:opacity-50">Turn on fallback</button></div>
        </form>
      ) : <p className="mt-3 text-xs text-zinc-500">Only a workspace owner can turn the fallback on or off.</p>}
      {error && <p role="alert" className="mt-2 text-xs text-rose-300">{error}</p>}
      {trustedKey && !issued && <p className="mt-3 text-xs text-zinc-500">V19&apos;s public key for V19_TRUSTED_KEY: <code className="break-all text-zinc-400">{trustedKey}</code></p>}
    </section>
  );
}

/** Review an emergency change made while V19 was unreachable. The server re-checks role and separation of duties. */
export function EmergencyChangeReview({ organizationId, requestId }: { organizationId: string; requestId: string }) {
  const router = useRouter();
  const [note, setNote] = useState(""); const [busy, setBusy] = useState(false); const [error, setError] = useState<string | null>(null);
  async function review() {
    setBusy(true); setError(null);
    try {
      const res = await fetch("/api/control/outage-fallback", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ organizationId, action: "review", id: requestId, note }) });
      const out = await res.json().catch(() => ({}));
      if (!res.ok || !out.ok) setError(out.error === "note_required" ? "Say what you checked (at least 10 characters)." : out.error === "self_review_forbidden" ? "You created the CI key that reported this, so another owner or admin must review it." : out.error === "forbidden" ? "Only owners and admins can review emergency changes." : "The review couldn't be saved. Refresh and try again.");
      else router.refresh();
    } finally { setBusy(false); }
  }
  return (
    <div className="mt-3 flex flex-wrap items-center gap-2">
      <label className="sr-only" htmlFor={`review-${requestId}`}>What you checked</label>
      <input id={`review-${requestId}`} value={note} onChange={(e) => setNote(e.target.value)} placeholder="What you checked, e.g. the change, its tests, that V19 was down" maxLength={1000} className="min-w-[240px] flex-1 rounded-lg border border-white/10 bg-black/30 px-3 py-1.5 text-sm" />
      <button type="button" disabled={busy} onClick={() => void review()} className="rounded-lg bg-zinc-100 px-3 py-1.5 text-sm font-medium text-zinc-950 disabled:opacity-50">Mark reviewed</button>
      {error && <p role="alert" className="w-full text-xs text-rose-300">{error}</p>}
    </div>
  );
}
