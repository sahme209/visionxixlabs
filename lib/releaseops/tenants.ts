/**
 * Tenants as first-class objects (parity: Octopus tenants). Pure.
 *
 * Onboarding a tenant creates its environments in one step from a template (for example
 * staging + production), each named <tenant>-<suffix> and tagged tenant:<tenant> (plus ring:<n> when the
 * tenant is in a rollout ring). Because tenants are environments with tags, every existing control
 * applies to them unchanged: approvals, change tickets, windows and freezes, variable sets selected by
 * tag, rings and fan-out. Archiving a tenant never deletes its environments or their history.
 */
import { ALL_ENVIRONMENT_TIERS } from "./environmentCreateResponder";

/** Live (not archived) tenants per workspace. */
export const MAX_TENANTS = 5000;
export const MAX_TENANT_ENVIRONMENTS = 6;
const SLUG = /^[a-z0-9][a-z0-9-]{0,20}$/;
const SUFFIX = /^[a-z0-9][a-z0-9-]{0,9}$/;

export interface TenantOnboarding {
  slug: string; name: string; ring: number | null; contactEmail: string | null; notes: string | null;
  environments: Array<{ slug: string; name: string; tier: string; tags: string[] }>;
}

export function planTenantOnboarding(raw: unknown): { ok: true; plan: TenantOnboarding } | { ok: false; errors: string[] } {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { ok: false, errors: ["body: an object is required"] };
  const r = raw as Record<string, unknown>;
  const errors: string[] = [];
  const slug = typeof r.slug === "string" ? r.slug.trim() : "";
  const name = typeof r.name === "string" ? r.name.trim() : "";
  if (!SLUG.test(slug)) errors.push("Short name: 1 to 21 lowercase letters, digits or dashes");
  if (!name || name.length > 80) errors.push("name: 1-80 characters");
  const ring = r.ring === undefined || r.ring === null ? null : r.ring;
  if (ring !== null && (typeof ring !== "number" || !Number.isInteger(ring) || ring < 0 || ring > 99)) errors.push("Rollout ring: a whole number from 0 to 99, written without leading zeros (for example 1, not 01)");
  const contactEmail = typeof r.contactEmail === "string" && r.contactEmail.trim() ? r.contactEmail.trim() : null;
  if (contactEmail && (contactEmail.length > 200 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contactEmail))) errors.push("contactEmail: an email address");
  const notes = typeof r.notes === "string" && r.notes.trim() ? r.notes.trim().slice(0, 2000) : null;
  const template = Array.isArray(r.environments) ? r.environments : [];
  if (template.length === 0 || template.length > MAX_TENANT_ENVIRONMENTS) errors.push(`environments: 1 to ${MAX_TENANT_ENVIRONMENTS}`);
  const environments: TenantOnboarding["environments"] = [];
  const seen = new Set<string>();
  template.forEach((t, i) => {
    const e = (t && typeof t === "object" ? t : {}) as Record<string, unknown>;
    const suffix = typeof e.suffix === "string" ? e.suffix.trim() : "";
    const tier = typeof e.tier === "string" ? e.tier : "";
    if (!SUFFIX.test(suffix)) { errors.push(`environments.${i}.suffix: 1-10 lowercase letters, digits or dashes`); return; }
    if (!(ALL_ENVIRONMENT_TIERS as readonly string[]).includes(tier)) { errors.push(`environments.${i}.tier: one of ${ALL_ENVIRONMENT_TIERS.join(", ")}`); return; }
    if (seen.has(suffix)) { errors.push(`environments.${i}.suffix: duplicate`); return; }
    seen.add(suffix);
    const label = typeof e.name === "string" && e.name.trim() ? e.name.trim().slice(0, 40) : suffix;
    environments.push({ slug: `${slug}-${suffix}`, name: `${name} ${label}`.slice(0, 80), tier, tags: [`tenant:${slug}`, ...(ring !== null ? [`ring:${ring}`] : [])].sort() });
  });
  return errors.length ? { ok: false, errors } : { ok: true, plan: { slug, name, ring: ring as number | null, contactEmail, notes, environments } };
}
