/**
 * A workspace's own API key policy, on top of V19's self-service rules (selfServiceApiKeyPolicy.ts):
 * owners and admins can make keys expire sooner than V19's 90 days, and require IP ranges on every
 * live key, like GitHub's organization token policy. Pure: no I/O, no runtime imports, so the
 * desktop can read the same words.
 *
 * A policy only ever tightens V19's rules. It applies to new keys, rotations and the back office;
 * keys made before it keep working and are listed as outside the policy.
 */
import { DEFAULT_EXPIRY_DAYS, MAX_EXPIRY_DAYS } from "./selfServiceApiKeyPolicy";

export type ApiKeyWorkspacePolicy = {
  /** Longest a new key may last, in days (1–90). Null = V19's 90 days. */
  maxDays: number | null;
  /** Every new live key must name the addresses it may be used from. */
  requireCidrsLive: boolean;
};

export const NO_API_KEY_POLICY: ApiKeyWorkspacePolicy = { maxDays: null, requireCidrsLive: false };

export type ApiKeyPolicyRefusal = "expiry_over_workspace_limit" | "ip_ranges_required";

export const API_KEY_POLICY_ERRORS: Record<ApiKeyPolicyRefusal | "api_key_policy_unavailable" | "max_days_invalid", string> = {
  expiry_over_workspace_limit: "This workspace's key policy makes keys expire sooner. Choose a shorter time.",
  ip_ranges_required: "This workspace's key policy needs live keys to name the addresses they're used from. Add allowed IP ranges.",
  api_key_policy_unavailable: "V19 couldn't read this workspace's key policy, so no key was made. Try again shortly.",
  max_days_invalid: "Keys can be limited to between 1 and 90 days.",
};

/** The choices both apps offer for the longest a key may last. */
export const POLICY_DAY_CHOICES: readonly number[] = [7, 14, 30, 60];

export function policyMaxDays(policy: ApiKeyWorkspacePolicy): number {
  return policy.maxDays ?? MAX_EXPIRY_DAYS;
}

/** What a new key lasts when nobody chooses: V19's 30 days, or less when the policy is shorter. */
export function policyDefaultDays(policy: ApiKeyWorkspacePolicy): number {
  return Math.min(DEFAULT_EXPIRY_DAYS, policyMaxDays(policy));
}

/** The expiry choices a form offers under the policy, never one it would refuse. */
export function policyExpiryChoices(policy: ApiKeyWorkspacePolicy, base: readonly number[] = [7, 30, 60, 90]): number[] {
  const max = policyMaxDays(policy);
  const kept = base.filter((d) => d <= max);
  return kept.includes(max) ? kept : [...kept, max].sort((a, b) => a - b);
}

export type PolicyInputDecision = { ok: true; policy: ApiKeyWorkspacePolicy } | { ok: false; error: "max_days_invalid" };

/** Reads a policy from a request body: maxDays a whole number 1–90 or null, requireCidrsLive a boolean. 90 means no limit of its own. */
export function parsePolicyInput(body: { maxDays?: unknown; requireCidrsLive?: unknown } | null | undefined): PolicyInputDecision {
  const raw = body?.maxDays;
  let maxDays: number | null = null;
  if (raw !== null && raw !== undefined) {
    if (typeof raw !== "number" || !Number.isInteger(raw) || raw < 1 || raw > MAX_EXPIRY_DAYS) return { ok: false, error: "max_days_invalid" };
    maxDays = raw === MAX_EXPIRY_DAYS ? null : raw;
  }
  return { ok: true, policy: { maxDays, requireCidrsLive: body?.requireCidrsLive === true } };
}

/** Whether a key may be made: its lifetime in days (already checked against V19's rules), its env and its IP ranges. */
export function checkKeyAgainstPolicy(policy: ApiKeyWorkspacePolicy, key: { days: number | null; env: string; cidrs: readonly string[] }): { ok: true } | { ok: false; error: ApiKeyPolicyRefusal } {
  if (policy.maxDays !== null && (key.days === null || key.days > policy.maxDays)) return { ok: false, error: "expiry_over_workspace_limit" };
  if (policy.requireCidrsLive && key.env === "live" && key.cidrs.length === 0) return { ok: false, error: "ip_ranges_required" };
  return { ok: true };
}

/** A rotation's new expiry, made no later than the policy allows. */
export function capExpiry(expiresAt: Date, policy: ApiKeyWorkspacePolicy, now: Date): Date {
  if (policy.maxDays === null) return expiresAt;
  const limit = now.getTime() + policy.maxDays * 86_400_000;
  return expiresAt.getTime() > limit ? new Date(limit) : expiresAt;
}

/** Whether the change loosens anything (a longer limit, or IP ranges no longer required): that raises a security alert. */
export function policyLoosened(before: ApiKeyWorkspacePolicy, after: ApiKeyWorkspacePolicy): boolean {
  return policyMaxDays(after) > policyMaxDays(before) || (before.requireCidrsLive && !after.requireCidrsLive);
}

/** One plain sentence for what the policy asks. */
export function policySentence(policy: ApiKeyWorkspacePolicy): string {
  const days = policy.maxDays === null ? `New keys last at most ${MAX_EXPIRY_DAYS} days (V19's limit)` : `New keys last at most ${policy.maxDays} ${policy.maxDays === 1 ? "day" : "days"}`;
  return policy.requireCidrsLive ? `${days}, and every live key names the addresses it's used from.` : `${days}; IP ranges are optional.`;
}

export type OutsidePolicyKey = { id: string; name: string; reasons: Array<"lasts_longer" | "no_ip_ranges"> };

/** Keys still working that a new key couldn't be today: they keep working, and are listed so someone can rotate or narrow them. */
export function keysOutsidePolicy(
  policy: ApiKeyWorkspacePolicy,
  keys: ReadonlyArray<{ id: string; name: string; env: string; createdAt: string | Date; expiresAt: string | Date | null; revokedAt: string | Date | null; allowedCidrs?: readonly string[] | null }>,
  now: Date,
): OutsidePolicyKey[] {
  const t = (v: string | Date) => (typeof v === "string" ? Date.parse(v) : v.getTime());
  const out: OutsidePolicyKey[] = [];
  for (const k of keys) {
    if (k.revokedAt || (k.expiresAt && t(k.expiresAt) <= now.getTime())) continue;
    const reasons: OutsidePolicyKey["reasons"] = [];
    if (policy.maxDays !== null && (!k.expiresAt || t(k.expiresAt) - t(k.createdAt) > policy.maxDays * 86_400_000 + 60_000)) reasons.push("lasts_longer");
    if (policy.requireCidrsLive && k.env === "live" && !(k.allowedCidrs?.length)) reasons.push("no_ip_ranges");
    if (reasons.length) out.push({ id: k.id, name: k.name, reasons });
  }
  return out;
}

/** "2 keys made before this policy don't follow it: …" or null when every working key does. */
export function outsidePolicyLine(outside: readonly OutsidePolicyKey[]): string | null {
  if (outside.length === 0) return null;
  const why = (k: OutsidePolicyKey) => k.reasons.map((r) => (r === "lasts_longer" ? "lasts longer" : "no IP ranges")).join(" and ");
  const shown = outside.slice(0, 3).map((k) => `${k.name} (${why(k)})`).join(", ");
  const more = outside.length > 3 ? `, and ${outside.length - 3} more` : "";
  return `${outside.length === 1 ? "1 working key doesn't" : `${outside.length} working keys don't`} follow this policy: ${shown}${more}. They keep working: rotate them to shorten them, or set the addresses they're used from.`;
}
