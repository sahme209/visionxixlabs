"use client";
import { useCallback, useEffect, useState } from "react";

interface TenantEnv { id: string; slug: string; name: string; tier: string; ring: number | null; releases: Array<{ repository: string; commit: string | null; ref: string | null; at: string }> }
interface Tenant { slug: string; name: string; ring: number | null; contactEmail: string | null; notes: string | null; archived: boolean; environments: TenantEnv[] }
interface Data { canEdit: boolean; isOwner: boolean; tenants: Tenant[]; untracked: string[] }
type Draft = { slug: string; name: string; ring: string; contactEmail: string; environments: Array<{ suffix: string; tier: string }> };

const ERRORS: Record<string, string> = {
  tenant_exists: "A tenant with that short name already exists.",
  environment_exists: "Some of these environments already exist. Choose another short name or suffixes.",
  workspace_admin_required: "Only owners and admins can onboard tenants.",
  workspace_owner_required: "Only an owner can move a tenant to an earlier ring, take it out of rings, or archive it.",
  governance_configuration_mutation_unavailable: "Governance is active for this workspace, so configuration changes go through review.",
};
const EMPTY: Draft = { slug: "", name: "", ring: "", contactEmail: "", environments: [{ suffix: "stg", tier: "stage" }, { suffix: "prod", tier: "prod" }] };

export function TenantsPanel() {
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState<string>();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [issues, setIssues] = useState<string[]>([]);

  const load = useCallback(async () => {
    const res = await fetch("/api/control/tenants", { cache: "no-store" }).catch(() => null);
    const body = res ? await res.json().catch(() => null) as { ok?: boolean; data?: Data } | null : null;
    if (body?.ok && body.data) { setData(body.data); setError(undefined); } else setError("Tenants could not be read.");
  }, []);
  useEffect(() => { void load(); }, [load]);

  async function onboard() {
    if (!draft) return;
    setIssues([]);
    const res = await fetch("/api/control/tenants", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ slug: draft.slug.trim(), name: draft.name.trim(), ring: draft.ring.trim() ? (/^(0|[1-9]\d?)$/.test(draft.ring.trim()) ? Number(draft.ring.trim()) : draft.ring.trim()) : null, contactEmail: draft.contactEmail.trim() || null, environments: draft.environments }) }).catch(() => null);
    const body = res ? await res.json().catch(() => null) as { ok?: boolean; error?: string; issues?: string[] } | null : null;
    if (res?.ok && body?.ok) { setDraft(null); await load(); return; }
    setIssues(body?.issues ?? []);
    setError(ERRORS[body?.error ?? ""] ?? (body?.error === "tenant_invalid" ? "Check the details:" : "The tenant could not be onboarded. Try again."));
  }
  async function patch(slug: string, change: Record<string, unknown>) {
    const res = await fetch("/api/control/tenants", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ slug, ...change }) }).catch(() => null);
    const body = res ? await res.json().catch(() => null) as { ok?: boolean; error?: string } | null : null;
    setError(res?.ok && body?.ok ? undefined : ERRORS[body?.error ?? ""] ?? "The change could not be saved.");
    await load();
  }

  return (
    <section className="mt-8">
      {data?.canEdit && !draft && <button type="button" onClick={() => setDraft(structuredClone(EMPTY))} className="inline-flex min-h-9 items-center rounded-full bg-[#f3f3f3] px-4 text-sm text-black">Onboard a tenant</button>}
      {draft && (
        <form onSubmit={(e) => { e.preventDefault(); void onboard(); }} aria-label="Onboard a tenant" className="mt-4 space-y-3 rounded-xl border border-white/10 p-4 text-xs">
          <div className="grid gap-3 sm:grid-cols-4">
            <label className="text-zinc-400">Name<input required value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value, slug: draft.slug || "" })} placeholder="Mercy Health" className="mt-1 block w-full rounded-lg border border-white/10 bg-black/30 px-3 py-2 text-sm text-zinc-100" /></label>
            <label className="text-zinc-400">Short name (lowercase letters, digits and dashes; capitals become lowercase)<input required value={draft.slug} onChange={(e) => setDraft({ ...draft, slug: e.target.value.toLowerCase() })} placeholder="mercy" className="mt-1 block w-full rounded-lg border border-white/10 bg-black/30 px-3 py-2 font-mono text-sm text-zinc-100" /></label>
            <label className="text-zinc-400">Rollout ring (optional, 0 to 99, no leading zeros)<input value={draft.ring} onChange={(e) => setDraft({ ...draft, ring: e.target.value })} placeholder="1" inputMode="numeric" className="mt-1 block w-full rounded-lg border border-white/10 bg-black/30 px-3 py-2 text-sm text-zinc-100" /></label>
            <label className="text-zinc-400">Contact email (optional)<input value={draft.contactEmail} onChange={(e) => setDraft({ ...draft, contactEmail: e.target.value })} className="mt-1 block w-full rounded-lg border border-white/10 bg-black/30 px-3 py-2 text-sm text-zinc-100" /></label>
          </div>
          <fieldset><legend className="text-zinc-400">Environments (named short name-suffix)</legend>
            {draft.environments.map((env, i) => (
              <div key={i} className="mt-1 flex gap-2">
                <input aria-label={`Suffix ${i + 1}`} value={env.suffix} onChange={(e) => setDraft({ ...draft, environments: draft.environments.map((x, j) => (j === i ? { ...x, suffix: e.target.value } : x)) })} className="w-28 rounded-lg border border-white/10 bg-black/30 px-2 py-1.5 font-mono text-sm text-zinc-100" />
                <select aria-label={`Tier ${i + 1}`} value={env.tier} onChange={(e) => setDraft({ ...draft, environments: draft.environments.map((x, j) => (j === i ? { ...x, tier: e.target.value } : x)) })} className="rounded-lg border border-white/10 bg-black/30 px-2 py-1.5 text-sm text-zinc-100">{["dev", "test", "qa", "uat", "stage", "preprod", "prod"].map((t) => <option key={t}>{t}</option>)}</select>
                <button type="button" disabled={draft.environments.length === 1} onClick={() => setDraft({ ...draft, environments: draft.environments.filter((_, j) => j !== i) })} className="px-2 text-zinc-400 disabled:opacity-40">Remove</button>
              </div>))}
            <button type="button" disabled={draft.environments.length >= 6} onClick={() => setDraft({ ...draft, environments: [...draft.environments, { suffix: "", tier: "dev" }] })} className="mt-2 rounded-full border border-white/15 px-3 py-1 text-zinc-200 disabled:opacity-40">Add environment</button>
          </fieldset>
          <div className="flex gap-2"><button type="submit" className="min-h-9 rounded-full bg-[#f3f3f3] px-4 text-sm text-black">Onboard</button><button type="button" onClick={() => { setDraft(null); setIssues([]); }} className="min-h-9 px-3 text-sm text-zinc-400">Cancel</button></div>
        </form>)}
      {error && <div role="alert" className="mt-3 text-sm text-amber-300">{error}{issues.length > 0 && <ul className="mt-1 list-disc pl-5 text-xs">{issues.map((x) => <li key={x}>{x}</li>)}</ul>}</div>}
      {data && data.tenants.length === 0 && !draft && <p className="mt-4 text-sm text-zinc-400">No tenants yet.</p>}
      {data && data.untracked.length > 0 && <p className="mt-4 text-xs text-zinc-500">Environments are tagged for tenants that aren&apos;t listed here: {data.untracked.join(", ")}. Onboard them with the same short name to track them.</p>}
      {data && data.tenants.length > 0 && (
        <ul className="mt-6 space-y-3">{data.tenants.map((t) => (
          <li key={t.slug} className={`rounded-xl border p-4 ${t.archived ? "border-white/5 opacity-60" : "border-white/8"}`}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div><p className="text-sm text-zinc-100">{t.name}{t.archived && <span className="ml-2 text-xs text-zinc-500">archived</span>}</p><p className="font-mono text-[12px] text-zinc-500">{t.slug} · {t.ring === null ? "no ring" : `ring ${t.ring}`}{t.contactEmail ? ` · ${t.contactEmail}` : ""}</p></div>
              {data.canEdit && !t.archived && <span className="flex gap-2 text-xs">
                <button type="button" onClick={() => void patch(t.slug, { ring: (t.ring ?? -1) + 1 })} className="rounded-full border border-white/10 px-3 py-1 text-zinc-200">Later ring</button>
                {data.isOwner && <button type="button" onClick={() => { if (window.confirm(`Archive ${t.name}? Its ${t.environments.length} environment(s) will take no new deployments, rollbacks or runbook runs. You can restore it later.`)) void patch(t.slug, { archived: true }); }} className="rounded-full border border-white/10 px-3 py-1 text-zinc-200">Archive</button>}
              </span>}
              {data.canEdit && data.isOwner && t.archived && <span className="flex gap-2 text-xs">
                <button type="button" onClick={() => void patch(t.slug, { archived: false })} className="rounded-full border border-white/10 px-3 py-1 text-zinc-200">Restore</button>
              </span>}
            </div>
            <ul className="mt-3 space-y-1.5 text-xs">{t.environments.map((e) => (
              <li key={e.id} className="flex flex-wrap gap-x-3"><span className="w-40 font-mono text-zinc-300">{e.slug}</span><span className="text-zinc-500">{e.tier}</span>
                <span className="text-zinc-400">{e.releases.length ? e.releases.map((r) => `${r.repository} ${r.ref ?? ""} (${(r.commit ?? "").slice(0, 7)})`).join(" · ") : "nothing deployed yet"}</span></li>))}
            </ul>
          </li>))}
        </ul>)}
    </section>
  );
}
