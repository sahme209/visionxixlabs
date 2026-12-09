import { describe, expect, it } from "vitest";
import { normalizeTags, parseSelector, planFanOut } from "../environmentTags";

describe("environment tags", () => {
  it("normalizes, de-duplicates and validates key:value tags", () => {
    expect(normalizeTags([" Tenant:Acme ", "tenant:acme", "ring:1"])).toEqual({ ok: true, tags: ["ring:1", "tenant:acme"] });
    expect(normalizeTags(["no-colon", "x:"])).toMatchObject({ ok: false, invalid: ["no-colon", "x:"] });
    expect(normalizeTags(["Ring:01"])).toMatchObject({ ok: false, invalid: ["Ring:01"], reasons: [expect.stringContaining("without leading zeros")] });
    expect(normalizeTags(Array.from({ length: 21 }, (_, i) => `t${i}:x`))).toMatchObject({ ok: false, reasons: ["An environment can have at most 20 tags (this has 21)."] });
  });
  it("parses selectors with AND terms and wildcards", () => {
    expect(parseSelector("tenant:* region:eu")).toEqual({ ok: true, terms: [{ key: "tenant", value: "*" }, { key: "region", value: "eu" }] });
    expect(parseSelector("bad")).toEqual({ ok: false });
    expect(parseSelector("")).toEqual({ ok: false });
  });
  it("plans fan-out in ring order, with unringed environments last", () => {
    const envs = [
      { id: "1", name: "Acme EU", tier: "prod", tags: ["tenant:acme", "region:eu", "ring:1"] },
      { id: "2", name: "Beta EU", tier: "prod", tags: ["tenant:beta", "region:eu", "ring:0"] },
      { id: "3", name: "Gamma EU", tier: "prod", tags: ["tenant:gamma", "region:eu"] },
      { id: "4", name: "Acme US", tier: "prod", tags: ["tenant:acme", "region:us", "ring:0"] },
    ];
    const out = planFanOut(envs, "tenant:* region:eu");
    expect(out.ok && out.plan.rings.map((r) => [r.ring, r.environments.map((e) => e.id)])).toEqual([[0, ["2"]], [1, ["1"]], [null, ["3"]]]);
    expect(planFanOut(envs, "nonsense")).toEqual({ ok: false, error: "selector_invalid" });
  });
});

import { normalizeTags as normalizeRingTags } from "../environmentTags";
describe("customer round 16: unambiguous ring tags", () => {
  it("refuses ring:00 and more than one ring tag", () => {
    expect(normalizeRingTags(["ring:00"])).toMatchObject({ ok: false });
    expect(normalizeRingTags(["ring:1", "ring:2"])).toMatchObject({ ok: false });
    expect(normalizeRingTags(["ring:0", "tenant:a"])).toMatchObject({ ok: true });
  });
});

describe("version rule tags", () => {
  it("keeps a version rule's range whole when typed with spaces", async () => {
    const { splitTagText } = await import("../environmentTags");
    expect(splitTagText("tier:prod version-rule:>=2.0.0 <3.0.0 ring:1")).toEqual(["tier:prod", "version-rule:>=2.0.0 <3.0.0", "ring:1"]);
    expect(splitTagText("version-rule:^2.4, region:eu")).toEqual(["version-rule:^2.4", "region:eu"]);
  });

  it("accepts a valid range and refuses an invalid one with a plain reason", async () => {
    const { normalizeTags } = await import("../environmentTags");
    expect(normalizeTags(["version-rule:>=2.0.0 <3.0.0", "tier:prod"])).toEqual({ ok: true, tags: ["tier:prod", "version-rule:>=2.0.0 <3.0.0"] });
    expect(normalizeTags(["version-rule:^2"])).toMatchObject({ ok: true });
    const bad = normalizeTags(["version-rule:latest"]);
    expect(bad).toMatchObject({ ok: false, invalid: ["version-rule:latest"] });
    expect(bad.ok ? "" : bad.reasons.join(" ")).toMatch(/version range/);
    expect(normalizeTags(["version-rule:^2", "version-rule:^3"])).toMatchObject({ ok: false });
  });
});

import { isRuleTag, plainTags, ruleTags } from "../environmentTags";
describe("V19 Code merge rule tags", () => {
  it("are told apart from the tags a person edits", () => {
    const tags = ["ring:1", "merge:approvals:2", "merge:conversations-resolved", "tenant:acme", "merge:path-block:infra/Prod/"];
    expect(plainTags(tags)).toEqual(["ring:1", "tenant:acme"]);
    expect(ruleTags(tags)).toEqual(["merge:approvals:2", "merge:conversations-resolved", "merge:path-block:infra/Prod/"]);
    expect(isRuleTag("mergeable:yes")).toBe(false);
  });
});

