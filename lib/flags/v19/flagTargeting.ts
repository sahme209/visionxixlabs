/**
 * Pure: who a V19 flag is for, beyond a plain percentage.
 *
 * A flag change may carry an audience. It is part of the change's content, so the approval, the audit entry
 * and an automatic revert all cover it exactly like the on/off state. Order of the decision, first match wins:
 *   1. "Never for" keys always get the off variant.
 *   2. "Always for" keys always get the on variant (as soon as the first step is applied).
 *   3. "Only where" rules: a context that does not match every rule gets the off variant.
 *   4. Everyone left takes part in the percentage rollout.
 * No audience means step 4 for everyone, exactly as before.
 */

export const TARGETING_OPS = ["in", "not_in", "starts_with", "ends_with"] as const;
export type TargetingOp = (typeof TARGETING_OPS)[number];
export interface TargetingRule { attribute: string; op: TargetingOp; values: string[] }
export interface Targeting { include: string[]; exclude: string[]; rules: TargetingRule[] }

export const MAX_TARGET_KEYS = 200;
export const MAX_TARGETING_RULES = 5;
export const MAX_RULE_VALUES = 50;
const MAX_VALUE_LENGTH = 128;
const ATTRIBUTE_RE = /^[A-Za-z][A-Za-z0-9_.-]{0,63}$/;

export type TargetingError = "targeting_invalid" | "targeting_keys_invalid" | "targeting_rules_invalid" | "targeting_key_in_both_lists";

function keyList(raw: unknown, max: number): string[] | null {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw) || raw.length > max) return null;
  const out: string[] = [];
  for (const v of raw) {
    if (typeof v !== "string") return null;
    const t = v.trim();
    if (t.length === 0 || t.length > MAX_VALUE_LENGTH) return null;
    if (!out.includes(t)) out.push(t);
  }
  return out.sort();
}

/** Check and normalise an audience. Empty (or absent) input means "no audience": null. */
export function validateTargeting(raw: unknown): { ok: true; value: Targeting | null } | { ok: false; error: TargetingError } {
  if (raw === undefined || raw === null) return { ok: true, value: null };
  if (typeof raw !== "object" || Array.isArray(raw)) return { ok: false, error: "targeting_invalid" };
  const x = raw as Record<string, unknown>;
  if (Object.keys(x).some((k) => k !== "include" && k !== "exclude" && k !== "rules")) return { ok: false, error: "targeting_invalid" };
  const include = keyList(x.include, MAX_TARGET_KEYS);
  const exclude = keyList(x.exclude, MAX_TARGET_KEYS);
  if (!include || !exclude) return { ok: false, error: "targeting_keys_invalid" };
  if (include.some((k) => exclude.includes(k))) return { ok: false, error: "targeting_key_in_both_lists" };
  const rules: TargetingRule[] = [];
  if (x.rules !== undefined && x.rules !== null) {
    if (!Array.isArray(x.rules) || x.rules.length > MAX_TARGETING_RULES) return { ok: false, error: "targeting_rules_invalid" };
    for (const r of x.rules) {
      if (!r || typeof r !== "object" || Array.isArray(r)) return { ok: false, error: "targeting_rules_invalid" };
      const rule = r as Record<string, unknown>;
      if (typeof rule.attribute !== "string" || !ATTRIBUTE_RE.test(rule.attribute) || rule.attribute === "targetingKey") return { ok: false, error: "targeting_rules_invalid" };
      if (!(TARGETING_OPS as readonly unknown[]).includes(rule.op)) return { ok: false, error: "targeting_rules_invalid" };
      const values = keyList(rule.values, MAX_RULE_VALUES);
      if (!values || values.length === 0) return { ok: false, error: "targeting_rules_invalid" };
      rules.push({ attribute: rule.attribute, op: rule.op as TargetingOp, values });
    }
  }
  if (include.length === 0 && exclude.length === 0 && rules.length === 0) return { ok: true, value: null };
  return { ok: true, value: { include, exclude, rules } };
}

/** Read a stored audience; anything unreadable is treated as none only by callers that say so. */
export function targetingOf(raw: unknown): Targeting | null {
  const r = validateTargeting(raw);
  return r.ok ? r.value : null;
}

function attributeText(v: unknown): string | null {
  if (typeof v === "string") return v;
  if (typeof v === "number" && Number.isFinite(v)) return String(v);
  if (typeof v === "boolean") return v ? "true" : "false";
  return null;
}

/** Does the context match one rule? A missing attribute matches only "not_in". */
export function ruleMatches(rule: TargetingRule, context: Record<string, unknown>): boolean {
  const text = attributeText(context[rule.attribute]);
  if (text === null) return rule.op === "not_in";
  switch (rule.op) {
    case "in": return rule.values.includes(text);
    case "not_in": return !rule.values.includes(text);
    case "starts_with": return rule.values.some((v) => text.startsWith(v));
    case "ends_with": return rule.values.some((v) => text.endsWith(v));
  }
}

export type AudienceDecision = "always_on" | "never" | "not_in_audience" | "rollout";

/** Where a context falls in an audience (steps 1 to 4 above). */
export function audienceDecision(targeting: Targeting | null, context: Record<string, unknown>): AudienceDecision {
  if (!targeting) return "rollout";
  const tk = typeof context.targetingKey === "string" ? context.targetingKey : null;
  if (tk !== null && targeting.exclude.includes(tk)) return "never";
  if (tk !== null && targeting.include.includes(tk)) return "always_on";
  if (!targeting.rules.every((r) => ruleMatches(r, context))) return "not_in_audience";
  return "rollout";
}

const OP_WORDS: Record<TargetingOp, string> = { in: "is", not_in: "is not", starts_with: "starts with", ends_with: "ends with" };

function listWords(values: readonly string[], max = 3): string {
  const shown = values.slice(0, max).join(", ");
  return values.length > max ? `${shown} and ${values.length - max} more` : shown;
}

/** One plain sentence per audience part, in decision order. Empty when there is no audience. */
export function describeTargeting(t: Targeting | null): string[] {
  if (!t) return [];
  const out: string[] = [];
  if (t.exclude.length) out.push(`Never for ${t.exclude.length === 1 ? t.exclude[0] : `${t.exclude.length} keys (${listWords(t.exclude)})`}`);
  if (t.include.length) out.push(`Always for ${t.include.length === 1 ? t.include[0] : `${t.include.length} keys (${listWords(t.include)})`}`);
  if (t.rules.length) out.push(`Only where ${t.rules.map((r) => `${r.attribute} ${OP_WORDS[r.op]} ${listWords(r.values)}`).join(" and ")}`);
  return out;
}

/** Stable text for hashing: lists are already sorted by validateTargeting. */
export function canonicalTargeting(t: Targeting | null): { include: string[]; exclude: string[]; rules: TargetingRule[] } | null {
  if (!t) return null;
  return { include: t.include, exclude: t.exclude, rules: t.rules.map((r) => ({ attribute: r.attribute, op: r.op, values: r.values })) };
}

/** Parse "a, b\nc" from a text box into a key list. */
export function keysFromText(text: string): string[] {
  return [...new Set(text.split(/[\n,]+/).map((s) => s.trim()).filter(Boolean))];
}
