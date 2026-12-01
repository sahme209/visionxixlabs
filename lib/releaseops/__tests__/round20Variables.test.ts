import { describe, expect, it } from "vitest";
import { looksLikeSecretValue, validateVariable } from "../scopedVariables";
import { tagLoosenings } from "../environmentTags";

describe("customer round 20: secrets that slipped through", () => {
  it("refuses secret-looking names and values Octopus users commonly have", () => {
    for (const key of ["LEDGER_DB_PW", "HMAC_KEY", "SENDGRID_KEY", "SMTP_AUTH", "OCTO_API"]) expect(validateVariable({ key, value: "x", scopeKey: "workspace" })).toContain("looks_like_secret_key");
    // Fake shapes, assembled at run time so secret scanners don't flag this test file.
    const fakes = [["SG", "abcdefghijklmnopqrstuv", "abcdefghijklmnopqrstuvwxyz012"].join("."), ["API", "ABCDEFGHIJKLMNOPQRSTUV12"].join("-"), "a".repeat(20) + "0123456789abcdef0123456789", "Server=db;User Id=x;Pass word=hunter2"];
    for (const value of fakes) expect(looksLikeSecretValue(value)).toBe(true);
    for (const value of ["eu-west-1", "https://api.example.com/v1", "40", "INFO"]) expect(looksLikeSecretValue(value)).toBe(false);
  });
  it("treats dropping rollout:all as loosening", () => {
    expect(tagLoosenings(["ring:1", "rollout:all"], ["ring:1"])).toEqual(["rollout:all removed, so it waits for one previous-ring environment instead of all"]);
  });
});

describe("tag-scoped freezes cover environments added later (round 20)", () => {
  it("hands a new tenant's environment the unexpired selector freezes that match its tags", async () => {
    const { inheritedSelectorFreezes, addFreeze } = await import("../deploymentFreeze");
    const { selectorMatches } = await import("../variableSets");
    const now = new Date("2026-12-01T00:00:00Z");
    const t1 = addFreeze(null, { startUtc: "2026-12-24T00:00:00.000Z", endUtc: "2027-01-05T00:00:00.000Z", reason: "Year-end close", selector: "tenant:*" }, now);
    const old = addFreeze(null, { startUtc: "2026-11-01T00:00:00.000Z", endUtc: "2026-11-02T00:00:00.000Z", reason: "Old", selector: "tenant:*" }, now);
    const plain = addFreeze(null, { startUtc: "2026-12-24T00:00:00.000Z", endUtc: "2027-01-05T00:00:00.000Z", reason: "Prod only" }, now);
    const rules = [t1.ok && t1.rule, t1.ok && t1.rule, old.ok && old.rule, plain.ok && plain.rule];
    expect(inheritedSelectorFreezes(["tenant:t2"], rules, now, selectorMatches)).toEqual([{ startUtc: "2026-12-24T00:00:00.000Z", endUtc: "2027-01-05T00:00:00.000Z", reason: "Year-end close", selector: "tenant:*" }]);
    expect(inheritedSelectorFreezes(["region:eu"], rules, now, selectorMatches)).toEqual([]);
  });
});
