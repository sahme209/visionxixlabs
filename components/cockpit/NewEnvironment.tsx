"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { ENVIRONMENT_TIER_CHOICES, environmentSlugProblem, slugFromName, tierFromName } from "@/lib/releaseops/environmentSlug";

const ERRORS: Record<string, string> = {
  forbidden_role: "Only an owner or admin can create environments.",
  auth_required: "Your session ended. Sign in again and retry.",
  slug_invalid: "That slug can't be used. Slugs use lowercase letters, digits and hyphens, and have at most 32 characters.",
  name_invalid: "Give the environment a display name.",
  tier_invalid: "Pick a tier from the list.",
  governance_configuration_mutation_unavailable: "This workspace's environments are managed from the desktop app. Create it there.",
  migration_pending: "Environments can't be created right now. Nothing was changed; try again in a few minutes.",
};

export function newEnvironmentError(code: string | undefined): string {
  return (code && ERRORS[code]) || "The environment wasn't created. Nothing was changed; try again.";
}

/**
 * Governance → Environment rules: the section heading with "New environment" beside it. The form
 * opens under the heading (already open when there are no environments), the slug and tier follow
 * the display name until the person changes them, and a lasting line says what was created. The
 * new row in the list below is marked once the page has the new environment.
 */
export function NewEnvironment({ heading, intro, canManage, environmentCount }: { heading: ReactNode; intro?: ReactNode; canManage: boolean; environmentCount: number }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [slug, setSlug] = useState("");
  const [tier, setTier] = useState<string>("dev");
  const [slugTouched, setSlugTouched] = useState(false);
  const [tierTouched, setTierTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState<{ name: string; slug: string; tier: string } | null>(null);
  const countAtCreate = useRef<number | null>(null);

  const formOpen = canManage && (open || (environmentCount === 0 && !created));
  const slugProblem = environmentSlugProblem(slug);

  // Once the refreshed list has the new environment, mark its row and bring it into view.
  useEffect(() => {
    if (!created || countAtCreate.current === null || environmentCount === countAtCreate.current) return;
    const row = document.querySelector<HTMLElement>(`[data-env-slug="${CSS.escape(created.slug)}"]`);
    if (!row) return;
    row.setAttribute("data-fresh", "");
    row.scrollIntoView?.({ block: "nearest" });
  }, [created, environmentCount]);

  function reset() {
    setName(""); setSlug(""); setTier("dev"); setSlugTouched(false); setTierTouched(false); setError(null);
  }

  async function submit() {
    setBusy(true); setError(null); setCreated(null);
    try {
      const res = await fetch("/api/dashboard/environment-create", { method: "POST", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: name.trim(), slug: slug.trim().toLowerCase(), tier }) }).catch(() => null);
      const body = res ? await res.json().catch(() => null) as { ok?: boolean; error?: string; data?: { slug: string; name: string; tier: string; created: boolean } } | null : null;
      if (!res?.ok || !body?.ok || !body.data) { setError(newEnvironmentError(body?.error)); return; }
      // The service answers an existing slug with the existing environment instead of an error.
      if (!body.data.created) { setError(`An environment with the slug ${body.data.slug} already exists (${body.data.name}). Nothing was changed; choose another slug.`); return; }
      countAtCreate.current = environmentCount;
      setCreated({ name: body.data.name, slug: body.data.slug, tier: body.data.tier });
      reset();
      setOpen(false);
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      <div className="cockpit-keys-head">
        {heading}
        {canManage && !formOpen && <button type="button" className="cockpit-btn" onClick={() => { setOpen(true); setCreated(null); }}>New environment</button>}
      </div>
      {intro}
      {formOpen && <form aria-label="Create an environment" className="cockpit-keys-form cockpit-envnew" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
        <div className="cockpit-envnew-fields">
          <div>
            <label htmlFor="env-name" className="block text-xs text-zinc-400">Display name</label>
            <input id="env-name" value={name} maxLength={80} placeholder="Staging" autoFocus={open} onChange={(e) => { const v = e.target.value; setName(v); setError(null); if (!slugTouched) setSlug(slugFromName(v)); if (!tierTouched) setTier(tierFromName(v) ?? "dev"); }} className="mt-1 w-full rounded-md border border-white/10 bg-black/30 px-3 py-2 text-sm" />
          </div>
          <div>
            <label htmlFor="env-slug" className="block text-xs text-zinc-400">Slug</label>
            <input id="env-slug" value={slug} maxLength={32} placeholder="staging" spellCheck={false} aria-invalid={slugProblem ? true : undefined} aria-describedby={slugProblem ? "env-slug-rule" : undefined} onChange={(e) => { setSlug(e.target.value); setSlugTouched(e.target.value !== ""); setError(null); }} className="mt-1 w-full rounded-md border border-white/10 bg-black/30 px-3 py-2 font-mono text-sm" />
          </div>
          <div>
            <label htmlFor="env-tier" className="block text-xs text-zinc-400">Tier</label>
            <select id="env-tier" value={tier} onChange={(e) => { setTier(e.target.value); setTierTouched(true); }} className="mt-1 w-full">{ENVIRONMENT_TIER_CHOICES.map((t) => <option key={t} value={t}>{t}</option>)}</select>
          </div>
        </div>
        {slugProblem && <p id="env-slug-rule" className="cockpit-envnew-line"><span aria-hidden="true" data-tone="amber" />{slugProblem}</p>}
        {tier === "prod" && !slugProblem && <p className="cockpit-envnew-note">A production environment starts with no approval rule. Give it one in the list below once it's created.</p>}
        {error && <div role="alert" className="cockpit-notice mt-3" data-tone="red"><p>{error}</p></div>}
        <div className="mt-4 flex items-center gap-2">
          <button type="submit" disabled={busy || !name.trim() || !slug.trim() || Boolean(slugProblem)} className="cockpit-btn cockpit-btn-primary disabled:opacity-50">{busy ? "Creating…" : "Create environment"}</button>
          {(environmentCount > 0 || open) && <button type="button" className="cockpit-btn" onClick={() => { reset(); setOpen(false); }}>Cancel</button>}
        </div>
      </form>}
      {created && <p role="status" className="cockpit-envnew-line cockpit-envnew-created"><span aria-hidden="true" data-tone="green" />{created.name} ({created.slug}) was created. {created.tier === "prod" ? "Give it an approval rule in the list below." : "It's in the list below."}</p>}
    </div>
  );
}
