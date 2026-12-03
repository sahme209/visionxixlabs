import { describe, expect, it } from "vitest";
import { compareVersions, decideVersionRule, parseVersion, parseVersionRange, versionRuleOf } from "../versionRule";

const sat = (range: string, tag: string) => {
  const t = parseVersionRange(range), v = parseVersion(tag);
  if (!t || !v) throw new Error(`bad ${range} ${tag}`);
  return t(v);
};

describe("versions", () => {
  it("parses tags with or without v and orders pre-releases before releases", () => {
    expect(parseVersion("v2.4.1")).toEqual({ major: 2, minor: 4, patch: 1, pre: [] });
    expect(parseVersion("2.4")).toBeNull();
    expect(parseVersion("release-7")).toBeNull();
    const c = (a: string, b: string) => compareVersions(parseVersion(a)!, parseVersion(b)!);
    expect(c("2.0.0-rc.1", "2.0.0")).toBe(-1);
    expect(c("2.0.0-rc.2", "2.0.0-rc.10")).toBe(-1);
    expect(c("2.0.0-alpha", "2.0.0-beta")).toBe(-1);
    expect(c("2.10.0", "2.9.9")).toBe(1);
  });
});

describe("ranges", () => {
  it("supports comparators, AND, OR, caret, tilde and wildcards", () => {
    expect(sat(">=2.0.0 <3.0.0", "v2.9.1")).toBe(true);
    expect(sat(">=2.0.0 <3.0.0", "3.0.0")).toBe(false);
    expect(sat(">= 2.0.0", "2.0.0")).toBe(true);
    expect(sat("^2.4.1", "2.99.0")).toBe(true);
    expect(sat("^2.4.1", "2.4.0")).toBe(false);
    expect(sat("^0.3.0", "0.4.0")).toBe(false);
    expect(sat("~2.4.1", "2.4.9")).toBe(true);
    expect(sat("~2.4.1", "2.5.0")).toBe(false);
    expect(sat("2.x", "2.7.3")).toBe(true);
    expect(sat("2.4", "2.5.0")).toBe(false);
    expect(sat(">2", "2.9.9")).toBe(false);
    expect(sat(">2", "3.0.0")).toBe(true);
    expect(sat("<=2.4", "2.4.9")).toBe(true);
    expect(sat("1.x || >=3.0.0", "3.1.0")).toBe(true);
    expect(sat("1.x || >=3.0.0", "2.0.0")).toBe(false);
    expect(sat("*", "0.0.1")).toBe(true);
  });
  it("keeps pre-releases out with stable", () => {
    expect(sat(">=2.0.0", "2.1.0-rc.1")).toBe(true);
    expect(sat(">=2.0.0 stable", "2.1.0-rc.1")).toBe(false);
    expect(sat("stable", "2.1.0")).toBe(true);
  });
  it("rejects what it doesn't understand", () => {
    expect(parseVersionRange("")).toBeNull();
    expect(parseVersionRange(">=two")).toBeNull();
    expect(parseVersionRange("latest")).toBeNull();
    expect(parseVersionRange("1.x ||")).toBeNull();
  });
});

describe("decideVersionRule", () => {
  const tags = ["tier:prod", "version-rule:>=2.0.0 <3.0.0 stable"];
  it("does nothing without a rule", () => {
    expect(versionRuleOf(["a:b"])).toBeNull();
    expect(decideVersionRule(["a:b"], "branch", "main")).toEqual({ ok: true });
  });
  it("lets matching tags through and refuses branches, non-matching tags and unreadable rules", () => {
    expect(decideVersionRule(tags, "tag", "v2.3.0")).toEqual({ ok: true });
    expect(decideVersionRule(tags, "branch", "main")).toMatchObject({ ok: false, error: "version_rule_requires_tag" });
    expect(decideVersionRule(tags, "tag", "v2.3.0-rc.1")).toMatchObject({ ok: false, error: "version_rule_not_met" });
    expect(decideVersionRule(tags, "tag", "nightly")).toMatchObject({ ok: false, error: "version_rule_not_met" });
    expect(decideVersionRule(["version-rule:latest"], "tag", "v1.0.0")).toMatchObject({ ok: false, error: "version_rule_invalid" });
  });
});
