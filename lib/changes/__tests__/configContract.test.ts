import { describe, expect, it } from "vitest";
import { evaluateContract, matchContract, type ConfigContractRule } from "../configContract";

const rule = (over: Partial<ConfigContractRule> = {}): ConfigContractRule => ({ target: "bot/features.json", format: "json", maxBytes: null, maxEntries: null, fieldCount: null, fieldDelimiter: ",", requiredKeys: [], maxGrowthPercent: null, ...over });

describe("config contracts", () => {
  it("prefers an exact target, then the longest prefix", () => {
    const rules = [rule({ target: "flags/*" }), rule({ target: "flags/payments/*" }), rule({ target: "flags/payments/limits" })];
    expect(matchContract(rules, "flags/payments/limits")!.target).toBe("flags/payments/limits");
    expect(matchContract(rules, "flags/payments/other")!.target).toBe("flags/payments/*");
    expect(matchContract(rules, "flags/x")!.target).toBe("flags/*");
    expect(matchContract(rules, "other")).toBeNull();
  });

  it("stops a feature file that doubled past its limit (Cloudflare, Nov 2025)", () => {
    const features = (n: number) => JSON.stringify(Array.from({ length: n }, (_, i) => ({ name: `f${i}`, weight: 1 })));
    expect(evaluateContract(rule({ maxEntries: 200, requiredKeys: ["name"] }), features(120), null).ok).toBe(true);
    const doubled = evaluateContract(rule({ maxEntries: 200, maxGrowthPercent: 50 }), features(240), { bytes: Buffer.byteLength(features(120)), entries: 120 });
    expect(doubled.ok).toBe(false);
    expect(doubled.violations.join(" ")).toMatch(/240 entries exceeds the limit of 200.*entries grew 100%/);
  });

  it("stops a channel file with a field too many (CrowdStrike, Jul 2024)", () => {
    const r = rule({ target: "sensor/channel-291", format: "lines", fieldCount: 20 });
    const row = (n: number) => Array.from({ length: n }, (_, i) => `v${i}`).join(",");
    expect(evaluateContract(r, `# header\n${row(20)}\n${row(20)}\n`, null)).toMatchObject({ ok: true, facts: { entries: 2 } });
    expect(evaluateContract(r, `${row(20)}\n${row(21)}\n`, null).violations).toEqual(["entry 2 has 21 fields, expected 20"]);
  });

  it("reports invalid JSON, missing keys and size", () => {
    expect(evaluateContract(rule(), "{nope", null).violations).toEqual(["content is not valid JSON"]);
    expect(evaluateContract(rule({ requiredKeys: ["name", "weight"] }), JSON.stringify([{ name: "a" }]), null).violations).toEqual(["entry 1 is missing weight"]);
    expect(evaluateContract(rule({ format: "text", maxBytes: 3 }), "abcd", null).violations).toEqual(["4 bytes exceeds the limit of 3"]);
  });
});
