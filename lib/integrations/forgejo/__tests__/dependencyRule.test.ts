import { describe, expect, it } from "vitest";
import { reviewDependencies } from "@/lib/depReview/depReviewKernel";
import {
  combineDependencyPolicies, decideDependencies, dependencyActions, dependencyPolicyTags, dependencyRuleFromTags, dependencySummary,
  UNREADABLE_DEPENDENCIES, withDependencyActions, withDependencyRuleTag, type DependencyEvidence,
} from "../dependencyRule";
import { decideMergeCheck, type MergeCheckInput, type MergeCheckRule } from "../mergeCheck";
import { mergePlanFor, requirementsFor } from "../mergeRequirements";
import { evaluatePull } from "../forgejoMergeCheckClient";

const HEAD = "b".repeat(40);
const npmLock = (pkgs: Record<string, Record<string, unknown>>, direct: Record<string, string> = {}) => JSON.stringify({
  name: "app", lockfileVersion: 3,
  packages: { "": { name: "app", dependencies: direct }, ...Object.fromEntries(Object.entries(pkgs).map(([k, v]) => [`node_modules/${k}`, v])) },
});

function rule(extra: Partial<MergeCheckRule> = {}): MergeCheckRule {
  return { branchPattern: "main", environmentName: "Production", requireChangeTicket: false, requireTestsPassing: false, requiredCheckNames: [], ...extra };
}

function input(extra: Partial<MergeCheckInput> = {}): MergeCheckInput {
  return {
    targetBranch: "main", headSha: HEAD, authorLogin: "dana", title: "Bump deps", body: "", labels: [],
    reviews: [{ reviewerLogin: "sam", state: "APPROVED", commitId: HEAD, dismissed: false }], statuses: [], rules: [rule()],
    contributors: { complete: true, logins: ["dana"] },
    ...extra,
  };
}

const gitDep = npmLock({ lib: { version: "1.0.0", resolved: "git+ssh://git@github.com/someone/lib.git#abc123" } }, { lib: "github:someone/lib" });
const review = (tags: string[] = [], after = gitDep) => reviewDependencies({ files: [{ path: "package-lock.json", before: npmLock({}), after }], tags });
const evidence = (tags: string[] = [], after = gitDep): DependencyEvidence => ({ complete: true, report: review(tags, after) });

describe("dependency rule tags", () => {
  it("switches the rule tag and keeps the rest", () => {
    expect(dependencyRuleFromTags(["prod", "merge:deps-review"])).toBe(true);
    expect(dependencyRuleFromTags(null)).toBe(false);
    expect(withDependencyRuleTag(["prod"], true)).toEqual(["prod", "merge:deps-review"]);
    expect(withDependencyRuleTag(["prod", "merge:deps-review"], false)).toEqual(["prod"]);
  });

  it("reads the dep- policy tags, ignoring unknown rules", () => {
    expect(dependencyPolicyTags(["prod", "DEP-BLOCK:git-source", "dep-warn:nope", "dep-registry:npm.corp.example", "merge:deps-review"]))
      .toEqual(["dep-block:git-source", "dep-registry:npm.corp.example"]);
    const actions = dependencyActions(["dep-block:git-source", "dep-off:new-direct"]);
    expect(actions["git-source"]).toBe("block");
    expect(actions["new-direct"]).toBe("off");
    expect(actions["checksum-changed"]).toBe("block");
  });

  it("writes only actions that differ from the default and keeps registries and other tags", () => {
    const next = withDependencyActions(["prod", "dep-block:url-source", "dep-registry:npm.corp.example"], { "git-source": "block", "url-source": "warn" });
    expect(next).toEqual(["prod", "dep-registry:npm.corp.example", "dep-block:git-source"]);
  });

  it("combines environments to the strictest action and the registries they all list", () => {
    const combined = combineDependencyPolicies([
      ["dep-off:git-source", "dep-registry:a.example", "dep-registry:b.example"],
      ["dep-block:git-source", "dep-off:new-direct", "dep-registry:a.example"],
    ]);
    expect(combined).toEqual(["dep-block:git-source", "dep-registry:a.example"]);
    expect(combineDependencyPolicies([])).toEqual([]);
  });
});

describe("deciding on the lockfile review", () => {
  it("never passes what wasn't read", () => {
    expect(decideDependencies(UNREADABLE_DEPENDENCIES).unverifiable).toBe(true);
    expect(decideDependencies(null).unverifiable).toBe(true);
    const yarn = reviewDependencies({ files: [{ path: "yarn.lock", before: null, after: null }] });
    const decision = decideDependencies({ complete: true, report: yarn });
    expect(decision.unverifiable).toBe(true);
    expect(decision.notChecked[0]).toMatch(/^yarn\.lock \(V19 does not read this kind of lockfile yet/);
  });

  it("passes a pull request with no lockfile change", () => {
    expect(decideDependencies({ complete: true, report: null })).toEqual({ unverifiable: false, notChecked: [], blocked: [], worthALook: [] });
    expect(dependencySummary({ complete: true, report: null })).toBe("This pull request changes no lockfile V19 knows of.");
  });

  it("blocks only what the policy blocks; the rest is worth a look", () => {
    const warned = decideDependencies(evidence());
    expect(warned.blocked).toEqual([]);
    expect(warned.worthALook).toContain("Installs from a Git repository: lib 1.0.0 (package-lock.json)");
    const blocked = decideDependencies(evidence(["dep-block:git-source"]));
    expect(blocked.blocked).toEqual(["Installs from a Git repository: lib 1.0.0 (package-lock.json)"]);
  });
});

describe("in the merge check", () => {
  const on = rule({ dependencyPolicy: ["dep-block:git-source"] });

  it("fails while the policy blocks a change, passes once it doesn't", () => {
    const verdict = decideMergeCheck(input({ rules: [on], dependencies: evidence(["dep-block:git-source"]) }));
    expect(verdict.state).toBe("failure");
    expect(verdict.reasons).toEqual(["dependency_blocked"]);
    expect(verdict.dependenciesBlocked).toEqual(["Installs from a Git repository: lib 1.0.0 (package-lock.json)"]);
    expect(verdict.description).toContain("the dependency policy blocks Installs from a Git repository: lib 1.0.0");
    expect(decideMergeCheck(input({ rules: [on], dependencies: evidence([]) })).state).toBe("success");
    expect(decideMergeCheck(input({ rules: [on], dependencies: { complete: true, report: null } })).state).toBe("success");
  });

  it("fails closed when lockfiles couldn't be checked, and ignores the rule when it's off or on another branch", () => {
    expect(decideMergeCheck(input({ rules: [on], dependencies: UNREADABLE_DEPENDENCIES })).reasons).toEqual(["dependencies_unverifiable"]);
    expect(decideMergeCheck(input({ rules: [on] })).reasons).toEqual(["dependencies_unverifiable"]);
    expect(decideMergeCheck(input({ dependencies: UNREADABLE_DEPENDENCIES })).state).toBe("success");
    expect(decideMergeCheck(input({ targetBranch: "develop", rules: [on], dependencies: UNREADABLE_DEPENDENCIES })).reasons).not.toContain("dependencies_unverifiable");
  });

  it("shows a Dependencies line in the checklist and the plan", () => {
    const line = (deps: DependencyEvidence) => requirementsFor({ rules: [on], verdict: decideMergeCheck(input({ rules: [on], dependencies: deps })), environments: ["Production"] }).find((item) => item.label === "Dependencies");
    expect(line(evidence(["dep-block:git-source"]))).toMatchObject({ state: "failed", detail: expect.stringContaining("The dependency policy blocks: Installs from a Git repository") });
    expect(line(evidence([]))).toMatchObject({ state: "ok", detail: expect.stringContaining("does not check for known vulnerabilities") });
    expect(line({ complete: true, report: reviewDependencies({ files: [{ path: "pnpm-lock.yaml", before: null, after: null }] }) })).toMatchObject({ state: "failed", detail: expect.stringContaining("V19 couldn't check pnpm-lock.yaml") });
    expect(mergePlanFor([on], "main").dependencies).toBe(true);
    expect(mergePlanFor([rule()], "main").dependencies).toBe(false);
  });

  it("asks the reader with the combined policy, and never passes without one", async () => {
    const client = { listOpenPullRequests: async () => [], listReviews: async () => [], readStatuses: async () => [], postStatus: async () => {} };
    const pull = { number: 4, title: "Bump", body: "", htmlUrl: "https://code.example/a/b/pulls/4", authorLogin: "dana", authorEmail: "", open: true, headSha: HEAD, targetBranch: "main", labels: [] };
    const second = rule({ environmentName: "Staging", dependencyPolicy: ["dep-block:new-direct", "dep-off:git-source"] });
    let asked: readonly string[] | null = null;
    const result = await evaluatePull(client, pull, [on, second], { dependencies: async (_pull, policy) => { asked = policy; return { complete: true, report: null }; } });
    expect(asked).toEqual(["dep-block:git-source", "dep-block:new-direct"]);
    expect(result.dependencies).toEqual({ complete: true, report: null });
    expect((await evaluatePull(client, pull, [on])).verdict.reasons).toContain("dependencies_unverifiable");
    expect((await evaluatePull(client, pull, [on], { dependencies: async () => { throw new Error("boom"); } })).verdict.reasons).toContain("dependencies_unverifiable");
    expect((await evaluatePull(client, pull, [rule()])).dependencies).toBeNull();
  });
});
