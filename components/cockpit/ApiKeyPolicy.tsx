"use client";
/**
 * Cockpit API keys → Key policy: owners and admins make this workspace's keys expire sooner than V19's
 * 90 days and require IP ranges on live keys. Rules in lib/security/apiKeyWorkspacePolicy.ts; saved by
 * PUT /api/control/api-keys/policy (audited; loosening raises a security alert).
 */
import { useState } from "react";
import { API_KEY_POLICY_ERRORS, POLICY_DAY_CHOICES, type ApiKeyWorkspacePolicy } from "@/lib/security/apiKeyWorkspacePolicy";

export type ApiKeyPolicyView = { policy: ApiKeyWorkspacePolicy; sentence: string; outsideLine: string | null; outside: unknown[] | null };

export function ApiKeyPolicy({ view, onSaved }: { view: ApiKeyPolicyView | null | "unavailable"; onSaved: (v: ApiKeyPolicyView) => void }) {
  const [editing, setEditing] = useState(false);
  const [maxDays, setMaxDays] = useState<number | null>(null);
  const [ranges, setRanges] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (view === null) return null;
  if (view === "unavailable") return <section aria-labelledby="key-policy-heading" className="mt-6 rounded-xl border border-white/8 p-4"><h2 id="key-policy-heading" className="text-sm font-medium text-zinc-100">Key policy</h2><p role="status" className="mt-2 text-xs text-zinc-400">V19 couldn&apos;t read this workspace&apos;s key policy right now, so new keys wait until it can. Reload to try again.</p></section>;

  function open() {
    if (view === null || view === "unavailable") return;
    setMaxDays(view.policy.maxDays); setRanges(view.policy.requireCidrsLive); setError(null); setEditing(true);
  }
  async function save() {
    setBusy(true); setError(null);
    const r = await fetch("/api/control/api-keys/policy", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ maxDays, requireCidrsLive: ranges }) }).then((x) => x.json()).catch(() => null);
    setBusy(false);
    if (r?.ok) { onSaved({ policy: r.policy, sentence: r.sentence, outsideLine: r.outsideLine ?? null, outside: r.outside ?? null }); setEditing(false); return; }
    setError((r?.error && (API_KEY_POLICY_ERRORS as Record<string, string>)[r.error]) ?? (r?.error === "owner_or_admin_required" ? "Only workspace owners and admins can change the key policy." : "The policy wasn't saved. Nothing changed; try again."));
  }

  return (
    <section aria-labelledby="key-policy-heading" id="key-policy" className="mt-6 rounded-xl border border-white/8 p-4">
      <div className="cockpit-keys-head">
        <h2 id="key-policy-heading" className="text-sm font-medium text-zinc-100">Key policy</h2>
        {!editing && <button type="button" onClick={open} className="cockpit-btn cockpit-btn-sm">Change</button>}
      </div>
      <p data-key-policy className="mt-1 text-xs text-zinc-300">{view.sentence}</p>
      <p className="mt-1 text-xs text-zinc-500">Applies to every new key and every rotation, from here, the desktop app and V19 staff. Keys made before keep working.</p>
      {view.outsideLine && <p data-key-policy-outside className="mt-2 text-xs font-medium text-zinc-200">{view.outsideLine}</p>}
      {view.outside === null && <p className="mt-2 text-xs text-zinc-500">V19 couldn&apos;t check which working keys follow this policy right now.</p>}
      {editing && <form aria-label="Change the key policy" className="cockpit-keys-form" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <label htmlFor="key-policy-days" className="block text-xs text-zinc-400">Longest a new key may last</label>
        <select id="key-policy-days" value={maxDays ?? 90} onChange={(e) => setMaxDays(Number(e.target.value) === 90 ? null : Number(e.target.value))} className="mt-1 w-full max-w-xs rounded-md border border-white/10 bg-black/30 px-3 py-2 text-sm">
          {POLICY_DAY_CHOICES.map((d) => <option key={d} value={d}>{d} days</option>)}
          <option value={90}>90 days (V19&apos;s limit)</option>
        </select>
        <label className="mt-3 flex items-start gap-2 text-sm text-zinc-300"><input type="checkbox" checked={ranges} onChange={(e) => setRanges(e.target.checked)} className="mt-1" /><span>Every live key names the addresses it&apos;s used from <span className="block text-xs text-zinc-500">A key without allowed IP ranges can be used from anywhere by whoever holds it. Test keys don&apos;t need ranges.</span></span></label>
        {error && <div role="alert" data-tone="red" className="cockpit-notice mt-3"><p>{error}</p></div>}
        <div className="mt-4 flex gap-2">
          <button type="submit" disabled={busy} className="cockpit-btn cockpit-btn-primary cockpit-btn-sm">{busy ? "Saving…" : "Save policy"}</button>
          <button type="button" disabled={busy} onClick={() => setEditing(false)} className="cockpit-btn cockpit-btn-sm">Cancel</button>
        </div>
      </form>}
    </section>
  );
}
