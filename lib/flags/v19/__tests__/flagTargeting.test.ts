import { describe, expect, it } from "vitest";
import { audienceDecision, describeTargeting, keysFromText, ruleMatches, validateTargeting } from "../flagTargeting";
import { evaluateFlag, flipContent, servedStateOf, stateAfterStep, describeState } from "../flagKernel";

const variants = { on: true, off: false };

describe("validateTargeting", () => {
  it("treats absent or empty as everyone", () => {
    expect(validateTargeting(undefined)).toEqual({ ok: true, value: null });
    expect(validateTargeting({ include: [], exclude: [], rules: [] })).toEqual({ ok: true, value: null });
  });
  it("normalises, sorts and dedupes keys", () => {
    const r = validateTargeting({ include: [" b ", "a", "a"], rules: [{ attribute: "plan", op: "in", values: ["pro", "enterprise"] }] });
    expect(r).toEqual({ ok: true, value: { include: ["a", "b"], exclude: [], rules: [{ attribute: "plan", op: "in", values: ["enterprise", "pro"] }] } });
  });
  it("refuses bad shapes", () => {
    expect(validateTargeting("x")).toEqual({ ok: false, error: "targeting_invalid" });
    expect(validateTargeting({ other: 1 })).toEqual({ ok: false, error: "targeting_invalid" });
    expect(validateTargeting({ include: [1] })).toEqual({ ok: false, error: "targeting_keys_invalid" });
    expect(validateTargeting({ include: ["a"], exclude: ["a"] })).toEqual({ ok: false, error: "targeting_key_in_both_lists" });
    expect(validateTargeting({ rules: [{ attribute: "targetingKey", op: "in", values: ["a"] }] })).toEqual({ ok: false, error: "targeting_rules_invalid" });
    expect(validateTargeting({ rules: [{ attribute: "plan", op: "regex", values: ["a"] }] })).toEqual({ ok: false, error: "targeting_rules_invalid" });
    expect(validateTargeting({ rules: [{ attribute: "plan", op: "in", values: [] }] })).toEqual({ ok: false, error: "targeting_rules_invalid" });
    expect(validateTargeting({ include: Array.from({ length: 201 }, (_, i) => `k${i}`) })).toEqual({ ok: false, error: "targeting_keys_invalid" });
  });
});

describe("audience decisions", () => {
  const t = validateTargeting({ include: ["vip"], exclude: ["blocked"], rules: [{ attribute: "plan", op: "in", values: ["enterprise"] }] });
  const audience = t.ok ? t.value : null;
  it("never beats always, always beats rules", () => {
    expect(audienceDecision(audience, { targetingKey: "blocked", plan: "enterprise" })).toBe("never");
    expect(audienceDecision(audience, { targetingKey: "vip", plan: "free" })).toBe("always_on");
    expect(audienceDecision(audience, { targetingKey: "x", plan: "free" })).toBe("not_in_audience");
    expect(audienceDecision(audience, { targetingKey: "x", plan: "enterprise" })).toBe("rollout");
    expect(audienceDecision(null, { targetingKey: "x" })).toBe("rollout");
  });
  it("a missing attribute only matches not_in", () => {
    expect(ruleMatches({ attribute: "region", op: "in", values: ["eu"] }, {})).toBe(false);
    expect(ruleMatches({ attribute: "region", op: "not_in", values: ["eu"] }, {})).toBe(true);
    expect(ruleMatches({ attribute: "email", op: "ends_with", values: ["@acme.com"] }, { email: "a@acme.com" })).toBe(true);
    expect(ruleMatches({ attribute: "beta", op: "in", values: ["true"] }, { beta: true })).toBe(true);
  });
  it("describes the audience in plain words", () => {
    expect(describeTargeting(audience)).toEqual(["Never for blocked", "Always for vip", "Only where plan is enterprise"]);
    expect(keysFromText("a, b\nc,,a")).toEqual(["a", "b", "c"]);
  });
});

describe("evaluation with an audience", () => {
  const t = validateTargeting({ include: ["vip"], exclude: ["blocked"], rules: [{ attribute: "plan", op: "in", values: ["enterprise"] }] });
  const targeting = t.ok ? t.value : null;
  const flag = (rolloutPercent: number, enabled = true) => ({ key: "new-checkout", type: "boolean" as const, variants, version: 3, state: { enabled, onVariant: "on", offVariant: "off", rolloutPercent, targeting } });
  it("serves by audience before the percentage split", () => {
    const vip = evaluateFlag(flag(10), { targetingKey: "vip" });
    expect(vip).toMatchObject({ ok: true, variant: "on", reason: "TARGETING_MATCH" });
    expect(evaluateFlag(flag(100), { targetingKey: "blocked", plan: "enterprise" })).toMatchObject({ variant: "off", reason: "TARGETING_MATCH" });
    expect(evaluateFlag(flag(100), { targetingKey: "x", plan: "free" })).toMatchObject({ variant: "off", reason: "TARGETING_MATCH" });
    expect(evaluateFlag(flag(100), { targetingKey: "x", plan: "enterprise" })).toMatchObject({ variant: "on", reason: "TARGETING_MATCH" });
  });
  it("an off flag ignores the audience", () => {
    expect(evaluateFlag(flag(100, false), { targetingKey: "vip" })).toMatchObject({ variant: "off", reason: "DISABLED" });
  });
  it("the audience is part of what is approved, but turning off is not", () => {
    const base = { flagKey: "f", environmentSlug: "prod", onVariant: "on", offVariant: "off", variants, plan: { steps: [100], stepMinutes: 0 } };
    expect(flipContent({ ...base, enabled: true, targeting })).not.toBe(flipContent({ ...base, enabled: true }));
    expect(flipContent({ ...base, enabled: false, targeting })).toBe(flipContent({ ...base, enabled: false }));
  });
  it("carries the audience through steps, stored state and words", () => {
    const s = stateAfterStep({ enabled: true, onVariant: "on", offVariant: "off", targeting }, 50);
    expect(s.targeting).toEqual(targeting);
    expect(servedStateOf(JSON.parse(JSON.stringify(s)), s)).toEqual(s);
    expect(describeState(s)).toBe("On for 50% of the audience (serves on; others off). Never for blocked. Always for vip. Only where plan is enterprise");
    expect(stateAfterStep({ enabled: false, onVariant: "on", offVariant: "off", targeting }, 100).targeting).toBeNull();
  });
});
