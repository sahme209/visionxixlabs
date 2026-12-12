/**
 * Naming rules for a new environment, shared by the desktop (Settings → Environments) and the
 * cockpit (Governance → Environment rules). Import-free so both apps can use it; the server keeps
 * its own check in environmentCreateResponder.
 */

export const ENVIRONMENT_TIER_CHOICES = ["dev", "test", "qa", "uat", "stage", "preprod", "prod"] as const;
export type EnvironmentTierChoice = (typeof ENVIRONMENT_TIER_CHOICES)[number];

export const ENVIRONMENT_SLUG = /^[a-z0-9][a-z0-9-]{0,31}$/;

export const ENVIRONMENT_SLUG_RULE = "Slugs use lowercase letters, digits and hyphens, start with a letter or digit, and have at most 32 characters (for example prod-eu).";

/** "EU Production" → "eu-production": lowercase letters, digits and single hyphens, at most 32 characters. */
export function slugFromName(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+/, "").slice(0, 32).replace(/-+$/, "");
}

/** A problem with a typed slug, or null when it is fine (or still empty). */
export function environmentSlugProblem(slug: string): string | null {
  return slug && !ENVIRONMENT_SLUG.test(slug.trim().toLowerCase()) ? ENVIRONMENT_SLUG_RULE : null;
}

/**
 * The tier a name most likely means ("EU Production" → prod, "Staging" → stage), or null when the
 * name says nothing about it. Only a suggestion: the person can always pick another tier.
 */
export function tierFromName(name: string): EnvironmentTierChoice | null {
  const words = name.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  const joined = words.join("-");
  if (/(^|-)pre-?prod(uction)?($|-)/.test(joined)) return "preprod";
  const has = (...w: string[]) => words.some((x) => w.includes(x));
  if (has("prod", "production", "live", "prd")) return "prod";
  if (has("stage", "staging", "stg")) return "stage";
  if (has("uat")) return "uat";
  if (has("qa")) return "qa";
  if (has("test", "testing")) return "test";
  if (has("dev", "development", "sandbox", "local")) return "dev";
  return null;
}
