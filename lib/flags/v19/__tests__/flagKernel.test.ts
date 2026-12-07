import { describe, expect, it } from "vitest";
import { bucketOf, bulkEtag, describePlan, describeState, evaluateFlag, flipContent, sha256Hex, stepBlastRadius, validateFlagDefinition, validatePlan } from "../flagKernel";

const variants = { on: true, off: false };
const flag = (state: { enabled: boolean; rolloutPercent: number }) => ({ key: "new-checkout", type: "boolean" as const, variants, version: 3, state: { onVariant: "on", offVariant: "off", ...state } });

describe("V19 Flags kernel", () => {
  it("validates flag definitions; boolean flags get on/off variants", () => {
    expect(validateFlagDefinition({ key: "new-checkout", name: "New checkout" })).toMatchObject({ ok: true, value: { type: "boolean", variants: { on: true, off: false }, defaultOnVariant: "on", defaultOffVariant: "off" } });
    expect(validateFlagDefinition({ key: "Bad Key", name: "x" })).toEqual({ ok: false, error: "flag_key_invalid" });
    expect(validateFlagDefinition({ key: "k", name: " " })).toEqual({ ok: false, error: "flag_name_required" });
    expect(validateFlagDefinition({ key: "theme", name: "Theme", type: "string", variants: { dark: "dark", light: "light" }, defaultOnVariant: "dark", defaultOffVariant: "light" }).ok).toBe(true);
    expect(validateFlagDefinition({ key: "theme", name: "Theme", type: "string", variants: { dark: 1, light: "light" }, defaultOnVariant: "dark", defaultOffVariant: "light" })).toEqual({ ok: false, error: "flag_variants_invalid" });
    expect(validateFlagDefinition({ key: "limit", name: "Limit", type: "number", variants: { a: 1, b: 2 }, defaultOnVariant: "a", defaultOffVariant: "a" })).toEqual({ ok: false, error: "flag_default_variant_invalid" });
  });

  it("accepts only rising rollout plans that end at 100%", () => {
    expect(validatePlan(undefined, undefined)).toEqual({ ok: true, value: { steps: [100], stepMinutes: 0 } });
    expect(validatePlan([10, 50, 100], 15)).toEqual({ ok: true, value: { steps: [10, 50, 100], stepMinutes: 15 } });
    expect(validatePlan([10, 50], 15)).toEqual({ ok: false, error: "rollout_steps_invalid" });
    expect(validatePlan([50, 10, 100], 15)).toEqual({ ok: false, error: "rollout_steps_invalid" });
    expect(validatePlan([1, 2, 3, 4, 5, 100], 15)).toEqual({ ok: false, error: "rollout_steps_invalid" });
    expect(validatePlan([10, 100], -1)).toEqual({ ok: false, error: "step_minutes_invalid" });
    expect(describePlan({ steps: [10, 50, 100], stepMinutes: 15 })).toBe("10% → 50% → 100%, 15 minutes apart");
  });

  it("hashes turning off the same way every time, and ties turning on to one request", () => {
    const base = { flagKey: "f", environmentSlug: "production", onVariant: "on", offVariant: "off", variants, plan: { steps: [100], stepMinutes: 0 } };
    expect(sha256Hex(flipContent({ ...base, enabled: false, requestId: "a" }))).toBe(sha256Hex(flipContent({ ...base, enabled: false, requestId: "b" })));
    expect(sha256Hex(flipContent({ ...base, enabled: true, requestId: "a" }))).not.toBe(sha256Hex(flipContent({ ...base, enabled: true, requestId: "b" })));
  });

  it("counts the users a step reaches as its blast radius", () => {
    expect(stepBlastRadius(true, 10, { enabled: false, onVariant: "on", offVariant: "off", rolloutPercent: 0 })).toBe(10);
    expect(stepBlastRadius(false, 100, { enabled: true, onVariant: "on", offVariant: "off", rolloutPercent: 25 })).toBe(25);
  });

  it("evaluates per OpenFeature: disabled, static, and a stable split by targeting key", () => {
    expect(evaluateFlag(flag({ enabled: false, rolloutPercent: 0 }), {})).toMatchObject({ ok: true, value: false, variant: "off", reason: "DISABLED" });
    expect(evaluateFlag(flag({ enabled: true, rolloutPercent: 100 }), {})).toMatchObject({ ok: true, value: true, reason: "STATIC", metadata: { version: 3 } });
    expect(evaluateFlag(flag({ enabled: true, rolloutPercent: 30 }), {})).toMatchObject({ ok: false, errorCode: "TARGETING_KEY_MISSING" });
    const a = evaluateFlag(flag({ enabled: true, rolloutPercent: 30 }), { targetingKey: "user-1" });
    expect(evaluateFlag(flag({ enabled: true, rolloutPercent: 30 }), { targetingKey: "user-1" })).toEqual(a);
    const share = Array.from({ length: 10_000 }, (_, i) => bucketOf("new-checkout", `u${i}`) < 3000).filter(Boolean).length;
    expect(share).toBeGreaterThan(2800);
    expect(share).toBeLessThan(3200);
  });

  it("changes the bulk ETag when a served state or the context changes", () => {
    const e1 = bulkEtag("env", [{ key: "a", version: 1 }], { targetingKey: "u" });
    expect(bulkEtag("env", [{ key: "a", version: 1 }], { targetingKey: "u" })).toBe(e1);
    expect(bulkEtag("env", [{ key: "a", version: 2 }], { targetingKey: "u" })).not.toBe(e1);
    expect(bulkEtag("env", [{ key: "a", version: 1 }], { targetingKey: "v" })).not.toBe(e1);
  });

  it("describes what an environment serves in plain words", () => {
    expect(describeState({ enabled: false, onVariant: "on", offVariant: "off", rolloutPercent: 0 })).toBe("Off (serves off)");
    expect(describeState({ enabled: true, onVariant: "on", offVariant: "off", rolloutPercent: 10 })).toBe("On for 10% (serves on; others off)");
  });
});
