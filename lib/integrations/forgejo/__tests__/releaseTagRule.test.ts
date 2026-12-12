import { describe, expect, it } from "vitest";
import {
  combineReleaseTagPatterns,
  decideReleaseTag,
  isV19OnlyProtection,
  matchingReleaseTagPattern,
  normalizeReleaseTagPattern,
  planTagProtection,
  protectionLine,
  protectionState,
  releaseTagPatternsFromTags,
  tagMatches,
  withReleaseTagPatterns,
  type TagProtection,
} from "../releaseTagRule";
import { isRuleTag } from "@/lib/releaseops/environmentTags";

const rule = (id: number, pattern: string, users: string[], teams: string[] = []): TagProtection => ({ id, pattern, users, teams });

describe("release tag patterns", () => {
  it("accepts globs and refuses what the server would read differently", () => {
    expect(normalizeReleaseTagPattern(" v* ")).toBe("v*");
    expect(normalizeReleaseTagPattern("release/2026-??")).toBe("release/2026-??");
    expect(normalizeReleaseTagPattern("*")).toBe("*");
    for (const bad of ["/^v.*$/", "-v*", ".v", "v..1", "a//b", "v{1,2}", "v[0-9]", "v 1", "", "x".repeat(61)]) {
      expect(normalizeReleaseTagPattern(bad)).toBeNull();
    }
  });

  it("reads, caps and writes the environment tags, keeping others", () => {
    const tags = ["prod", "merge:release-tags:v*", "merge:release-tags:v*", "merge:release-tags:/bad/", "merge:secrets-block"];
    expect(releaseTagPatternsFromTags(tags)).toEqual(["v*"]);
    expect(releaseTagPatternsFromTags(["a", "b", "c", "d", "e", "f"].map((p) => `merge:release-tags:${p}*`))).toHaveLength(5);
    expect(withReleaseTagPatterns(tags, ["rel-*", "bad pattern", "rel-*"])).toEqual(["prod", "merge:secrets-block", "merge:release-tags:rel-*"]);
    expect(withReleaseTagPatterns(tags, [])).toEqual(["prod", "merge:secrets-block"]);
    expect(isRuleTag("merge:release-tags:v*")).toBe(true);
    expect(combineReleaseTagPatterns([["v*"], ["rel-*", "v*"]])).toEqual(["v*", "rel-*"]);
  });

  it("matches like the server: whole name, case-sensitive, * crosses /", () => {
    // Observed on Gitea 1.25: v* protected v1/2 and v but not xv1 or V1; rc? protected rc1 but not rc12.
    expect(tagMatches("v*", "v1/2")).toBe(true);
    expect(tagMatches("v*", "v")).toBe(true);
    expect(tagMatches("v*", "xv1")).toBe(false);
    expect(tagMatches("v*", "V1")).toBe(false);
    expect(tagMatches("rc?", "rc1")).toBe(true);
    expect(tagMatches("rc?", "rc12")).toBe(false);
    expect(tagMatches("v1.0", "v1x0")).toBe(false);
    expect(matchingReleaseTagPattern(["rel-*", "v*"], "v2.0.0")).toBe("v*");
    expect(matchingReleaseTagPattern(["rel-*"], "v2.0.0")).toBeNull();
  });
});

describe("server protection", () => {
  it("says who else may create the tags", () => {
    expect(protectionState("v*", [], "bot")).toEqual({ kind: "missing" });
    expect(protectionState("v*", [rule(1, "v*", ["Bot"])], "bot")).toEqual({ kind: "only_v19" });
    expect(protectionState("v*", [rule(1, "v*", ["bot", "dana"], ["ops"])], "bot")).toEqual({ kind: "others_too", users: ["dana"], teams: ["ops"] });
    expect(protectionState("v*", [rule(1, "v*", ["dana"])], "bot")).toEqual({ kind: "v19_left_out" });
    expect(isV19OnlyProtection(rule(1, "v*", ["bot"]), "BOT")).toBe(true);
    expect(isV19OnlyProtection(rule(1, "v*", ["bot"], ["ops"]), "bot")).toBe(false);
  });

  it("adds missing rules, never touches someone else's, removes only V19's own for dropped patterns", () => {
    const protections = [rule(1, "v*", ["dana"]), rule(2, "old-*", ["bot"]), rule(3, "keep-*", ["bot", "dana"])];
    expect(planTagProtection({ wanted: ["v*", "rel-*"], protections, v19Login: "bot" })).toEqual({ create: ["rel-*"], remove: [] });
    expect(planTagProtection({ wanted: ["v*"], protections, v19Login: "bot", dropped: ["old-*", "keep-*", "v*"] }).remove.map((r) => r.id)).toEqual([2]);
  });

  it("words each state plainly", () => {
    expect(protectionLine("v*", { kind: "only_v19" })).toBe("Only V19 can create or delete v* tags.");
    expect(protectionLine("v*", { kind: "others_too", users: ["dana"], teams: ["ops"] })).toContain("dana, team ops");
    expect(protectionLine("v*", null)).toContain("couldn't read");
  });
});

describe("decideReleaseTag", () => {
  it("lets other tags through, needs merged code for release tags, and fails closed", () => {
    expect(decideReleaseTag({ tag: "nightly", patterns: ["v*"], defaultBranch: null, aheadOfDefault: null })).toEqual({ ok: true, pattern: null });
    expect(decideReleaseTag({ tag: "v1", patterns: ["v*"], defaultBranch: "main", aheadOfDefault: 0 })).toEqual({ ok: true, pattern: "v*" });
    expect(decideReleaseTag({ tag: "v1", patterns: ["v*"], defaultBranch: "main", aheadOfDefault: 3 })).toEqual({ ok: false, error: "release_tag_unmerged", pattern: "v*", defaultBranch: "main" });
    expect(decideReleaseTag({ tag: "v1", patterns: ["v*"], defaultBranch: "main", aheadOfDefault: null })).toEqual({ ok: false, error: "release_tags_unverifiable" });
    expect(decideReleaseTag({ tag: "anything", patterns: null, defaultBranch: "main", aheadOfDefault: 0 })).toEqual({ ok: false, error: "release_tags_unverifiable" });
  });
});
