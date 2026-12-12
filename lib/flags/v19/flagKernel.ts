/**
 * V19 Flags kernel (pure, no I/O): flag definitions, the governed content of a flag change, rollout plans
 * and OpenFeature evaluation. Shared by the cockpit, the /api/v1/flags API and the OFREP endpoints.
 *
 * A flag change is governed like any production change: its content (what the environment will serve and
 * the rollout plan) is hashed, every rollout step is a governed change with that hash and a growing blast
 * radius, so freezes, change windows, approvals and staged rollout all apply. Evaluation is deterministic:
 * the same targeting key always lands in the same bucket, so widening 10% → 50% keeps the first 10%.
 */
import { audienceDecision, canonicalTargeting, describeTargeting, targetingOf, type Targeting } from "./flagTargeting";
import { createHash } from "node:crypto";

export const FLAG_TYPES = ["boolean", "string", "number"] as const;
export type FlagType = (typeof FLAG_TYPES)[number];
export type FlagValue = boolean | string | number;
export type Variants = Record<string, FlagValue>;

export const MAX_VARIANTS = 10;
export const MAX_ROLLOUT_STEPS = 5;
export const MAX_STEP_MINUTES = 7 * 24 * 60;
/** How long after its last step a flip is still watched for an automatic revert. */
export const WATCH_MINUTES_AFTER_LAST_STEP = 60;

const KEY_RE = /^[a-z0-9][a-z0-9._-]{0,62}$/;
const VARIANT_RE = /^[a-z0-9][a-z0-9_-]{0,31}$/;

export function isFlagKey(v: unknown): v is string { return typeof v === "string" && KEY_RE.test(v); }

export type FlagDefinitionError = "flag_key_invalid" | "flag_name_required" | "flag_type_invalid" | "flag_variants_invalid" | "flag_default_variant_invalid";

export interface FlagDefinition { key: string; name: string; description: string; type: FlagType; variants: Variants; defaultOnVariant: string; defaultOffVariant: string }

/** Validate a new flag. Boolean flags always have exactly the variants on=true and off=false. */
export function validateFlagDefinition(raw: Record<string, unknown>): { ok: true; value: FlagDefinition } | { ok: false; error: FlagDefinitionError } {
  if (!isFlagKey(raw.key)) return { ok: false, error: "flag_key_invalid" };
  const name = typeof raw.name === "string" ? raw.name.trim().slice(0, 120) : "";
  if (!name) return { ok: false, error: "flag_name_required" };
  const description = typeof raw.description === "string" ? raw.description.trim().slice(0, 1000) : "";
  const type = raw.type ?? "boolean";
  if (!(FLAG_TYPES as readonly unknown[]).includes(type)) return { ok: false, error: "flag_type_invalid" };
  if (type === "boolean") return { ok: true, value: { key: raw.key, name, description, type: "boolean", variants: { on: true, off: false }, defaultOnVariant: "on", defaultOffVariant: "off" } };
  const v = raw.variants;
  if (!v || typeof v !== "object" || Array.isArray(v)) return { ok: false, error: "flag_variants_invalid" };
  const entries = Object.entries(v as Record<string, unknown>);
  if (entries.length < 2 || entries.length > MAX_VARIANTS) return { ok: false, error: "flag_variants_invalid" };
  const variants: Variants = {};
  for (const [name, value] of entries) {
    if (!VARIANT_RE.test(name)) return { ok: false, error: "flag_variants_invalid" };
    if (type === "string" && (typeof value !== "string" || value.length > 500)) return { ok: false, error: "flag_variants_invalid" };
    if (type === "number" && (typeof value !== "number" || !Number.isFinite(value))) return { ok: false, error: "flag_variants_invalid" };
    variants[name] = value as FlagValue;
  }
  const on = raw.defaultOnVariant, off = raw.defaultOffVariant;
  if (typeof on !== "string" || typeof off !== "string" || !(on in variants) || !(off in variants) || on === off) return { ok: false, error: "flag_default_variant_invalid" };
  return { ok: true, value: { key: raw.key, name, description, type: type as FlagType, variants, defaultOnVariant: on, defaultOffVariant: off } };
}

/** Stored variants, read defensively. */
export function variantsOf(raw: unknown): Variants {
  const out: Variants = {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) if (typeof v === "boolean" || typeof v === "string" || (typeof v === "number" && Number.isFinite(v))) out[k] = v;
  return out;
}

// ---------- rollout plans ----------

export interface RolloutPlan { steps: number[]; stepMinutes: number }
export type PlanError = "rollout_steps_invalid" | "step_minutes_invalid";

/** Steps rise strictly and end at 100: [10, 50, 100]. `[]` or missing means all at once ([100]). */
export function validatePlan(rawSteps: unknown, rawMinutes: unknown): { ok: true; value: RolloutPlan } | { ok: false; error: PlanError } {
  const steps = rawSteps === undefined || (Array.isArray(rawSteps) && rawSteps.length === 0) ? [100] : rawSteps;
  if (!Array.isArray(steps) || steps.length > MAX_ROLLOUT_STEPS) return { ok: false, error: "rollout_steps_invalid" };
  for (let i = 0; i < steps.length; i++) {
    const s = steps[i];
    if (typeof s !== "number" || !Number.isInteger(s) || s < 1 || s > 100 || (i > 0 && s <= (steps[i - 1] as number))) return { ok: false, error: "rollout_steps_invalid" };
  }
  if (steps[steps.length - 1] !== 100) return { ok: false, error: "rollout_steps_invalid" };
  const minutes = rawMinutes === undefined ? 15 : rawMinutes;
  if (typeof minutes !== "number" || !Number.isInteger(minutes) || minutes < 0 || minutes > MAX_STEP_MINUTES) return { ok: false, error: "step_minutes_invalid" };
  return { ok: true, value: { steps: steps as number[], stepMinutes: steps.length === 1 ? 0 : minutes } };
}

/** "10% → 50% → 100%, 15 minutes apart" */
export function describePlan(p: RolloutPlan): string {
  if (p.steps.length === 1) return "Everyone at once";
  return `${p.steps.map((s) => `${s}%`).join(" → ")}, ${p.stepMinutes} minute${p.stepMinutes === 1 ? "" : "s"} apart`;
}

// ---------- governed content ----------

export interface ServedState { enabled: boolean; onVariant: string; offVariant: string; rolloutPercent: number; /** Who the flag is for beyond the percentage; absent or null means everyone takes part in the rollout. */ targeting?: Targeting | null }

/**
 * The exact content a flag change applies, as canonical JSON. Turning a flag off carries only what is
 * served when off, so it hashes the same as the flag's earlier off state: V19 then treats it as a revert
 * (no freeze or staging stops it; the environment's approval rule still applies).
 */
export function flipContent(input: { flagKey: string; environmentSlug: string; enabled: boolean; onVariant: string; offVariant: string; variants: Variants; plan: RolloutPlan; targeting?: Targeting | null; /** Ties turning on to one request, so a halted attempt doesn't block a later, fixed one. */ requestId?: string }): string {
  const body = input.enabled
    ? { v: 1, flag: input.flagKey, environment: input.environmentSlug, enabled: true, on: { variant: input.onVariant, value: input.variants[input.onVariant] ?? null }, off: { variant: input.offVariant, value: input.variants[input.offVariant] ?? null }, plan: { steps: input.plan.steps, stepMinutes: input.plan.stepMinutes }, ...(input.targeting ? { audience: canonicalTargeting(input.targeting) } : {}), ...(input.requestId ? { request: input.requestId } : {}) }
    : { v: 1, flag: input.flagKey, environment: input.environmentSlug, enabled: false, off: { variant: input.offVariant, value: input.variants[input.offVariant] ?? null } };
  return JSON.stringify(body);
}

export function sha256Hex(text: string): string { return createHash("sha256").update(text, "utf8").digest("hex"); }

/** The governed-change target of a flag (one per flag; the environment is separate). */
export function flagTarget(flagKey: string): string { return `flag:${flagKey}`; }

/** The share of users a step changes: turning on reaches the step's share; turning off reaches whoever had it on. */
export function stepBlastRadius(enabled: boolean, step: number, current: ServedState): number {
  if (enabled) return step;
  return Math.max(1, current.enabled ? current.rolloutPercent : 100);
}

/** What the environment serves once a step is applied. */
export function stateAfterStep(flip: { enabled: boolean; onVariant: string; offVariant: string; targeting?: Targeting | null }, step: number): ServedState {
  return flip.enabled ? { enabled: true, onVariant: flip.onVariant, offVariant: flip.offVariant, rolloutPercent: step, targeting: flip.targeting ?? null } : { enabled: false, onVariant: flip.onVariant, offVariant: flip.offVariant, rolloutPercent: 0, targeting: null };
}

export function servedStateOf(raw: unknown, fallback: ServedState): ServedState {
  const x = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  if (typeof x.enabled !== "boolean" || typeof x.onVariant !== "string" || typeof x.offVariant !== "string" || typeof x.rolloutPercent !== "number") return fallback;
  return { enabled: x.enabled, onVariant: x.onVariant, offVariant: x.offVariant, rolloutPercent: Math.max(0, Math.min(100, Math.round(x.rolloutPercent))), targeting: x.enabled ? targetingOf(x.targeting) : null };
}

/** "On for 50% (variant on)", "Off (variant off)" */
export function describeState(s: ServedState): string {
  if (!s.enabled) return `Off (serves ${s.offVariant})`;
  const audience = describeTargeting(s.targeting ?? null);
  if (audience.length) return `${s.rolloutPercent >= 100 ? `On (serves ${s.onVariant})` : `On for ${s.rolloutPercent}% of the audience (serves ${s.onVariant}; others ${s.offVariant})`}. ${audience.join(". ")}`;
  return s.rolloutPercent >= 100 ? `On for everyone (serves ${s.onVariant})` : `On for ${s.rolloutPercent}% (serves ${s.onVariant}; others ${s.offVariant})`;
}

// ---------- OpenFeature evaluation ----------

/** OpenFeature resolution reasons and error codes used here. */
export type EvalReason = "STATIC" | "SPLIT" | "DISABLED" | "DEFAULT" | "TARGETING_MATCH";
export type EvalErrorCode = "FLAG_NOT_FOUND" | "TARGETING_KEY_MISSING" | "PARSE_ERROR" | "INVALID_CONTEXT" | "GENERAL";

export type Evaluation =
  | { ok: true; key: string; value: FlagValue; variant: string; reason: EvalReason; metadata: { flagType: FlagType; version: number } }
  | { ok: false; key: string; errorCode: EvalErrorCode; errorDetails: string };

/** Bucket 0..9999 for a targeting key, stable per flag. */
export function bucketOf(flagKey: string, targetingKey: string): number {
  const h = createHash("sha256").update(`${flagKey}\u0000${targetingKey}`, "utf8").digest();
  return h.readUInt32BE(0) % 10_000;
}

export interface EvaluableFlag { key: string; type: FlagType; variants: Variants; state: ServedState; version: number }

export function evaluateFlag(flag: EvaluableFlag, context: Record<string, unknown>): Evaluation {
  const meta = { flagType: flag.type, version: flag.version };
  const serve = (variant: string, reason: EvalReason): Evaluation => {
    if (!(variant in flag.variants)) return { ok: false, key: flag.key, errorCode: "GENERAL", errorDetails: `variant ${variant} is not defined` };
    return { ok: true, key: flag.key, value: flag.variants[variant], variant, reason, metadata: meta };
  };
  const s = flag.state;
  if (!s.enabled || s.rolloutPercent <= 0) return serve(s.offVariant, "DISABLED");
  const audience = s.targeting ?? null;
  if (audience) {
    const where = audienceDecision(audience, context);
    if (where === "never" || where === "not_in_audience") return serve(s.offVariant, "TARGETING_MATCH");
    if (where === "always_on") return serve(s.onVariant, "TARGETING_MATCH");
    if (s.rolloutPercent >= 100) return serve(s.onVariant, "TARGETING_MATCH");
  }
  if (s.rolloutPercent >= 100) return serve(s.onVariant, "STATIC");
  const tk = context.targetingKey;
  if (typeof tk !== "string" || tk.length === 0) return { ok: false, key: flag.key, errorCode: "TARGETING_KEY_MISSING", errorDetails: `${flag.key} is rolled out to ${s.rolloutPercent}%: send a targetingKey (such as a user or account id) so each one gets a stable answer.` };
  if (tk.length > 512) return { ok: false, key: flag.key, errorCode: "INVALID_CONTEXT", errorDetails: "targetingKey is longer than 512 characters" };
  return serve(bucketOf(flag.key, tk) < s.rolloutPercent * 100 ? s.onVariant : s.offVariant, "SPLIT");
}

/** ETag for a bulk evaluation: changes whenever any served state changes or the context differs. */
export function bulkEtag(environmentId: string, flags: Array<{ key: string; version: number }>, context: Record<string, unknown>): string {
  const ctx = JSON.stringify(Object.keys(context).sort().map((k) => [k, context[k]]));
  const body = [environmentId, ...flags.map((f) => `${f.key}@${f.version}`).sort(), ctx].join("\n");
  return `"${sha256Hex(body).slice(0, 32)}"`;
}
