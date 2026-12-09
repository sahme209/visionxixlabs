import { describe, expect, it } from "vitest";
import {
  branchMatches, branchPatternOk, branchPreviewSkip, branchPreviewSlot, branchPreviewsOf, branchPushDecision,
  branchDomainOf, branchSlotsToRetire, describeBranchPreviews, idleBranchSlots, validateBranchPreviews,
} from "@/lib/hosting/hostingBranchPreviews";
import { SLOT_RE } from "@/lib/hosting/hostingKernel";

const SHA = "a".repeat(40);
const push = (over: Record<string, unknown> = {}) => ({ ref: "refs/heads/feature/login", after: SHA, installation: { id: 42 }, repository: { full_name: "Acme/Web" }, head_commit: { message: "Add login\n\nlonger body" }, ...over });

describe("branch patterns", () => {
  it("accepts names and * patterns, refuses unsafe ones", () => {
    for (const ok of ["main", "feature/*", "*", "release-1.2", "user/*/wip"]) expect(branchPatternOk(ok)).toBe(true);
    for (const bad of ["", "-x", "a..b", "a//b", "feature/", "x.lock", "has space", "a".repeat(101), 3]) expect(branchPatternOk(bad)).toBe(false);
  });
  it("validates a list: trims, drops blanks and duplicates, caps at 10", () => {
    expect(validateBranchPreviews([" feature/* ", "", "feature/*", "staging"])).toEqual({ ok: true, value: { branches: ["feature/*", "staging"], domains: [] } });
    expect(validateBranchPreviews("feature/*")).toEqual({ ok: false, error: "branch_previews_invalid" });
    expect(validateBranchPreviews(["ok", "a..b"])).toEqual({ ok: false, error: "branch_previews_invalid" });
    expect(validateBranchPreviews(Array.from({ length: 11 }, (_, i) => `b${i}`))).toEqual({ ok: false, error: "too_many_branch_patterns" });
  });
  it("reads the saved setting from routing JSON, ignoring junk", () => {
    expect(branchPreviewsOf(null)).toEqual({ branches: [], domains: [] });
    expect(branchPreviewsOf({ branchPreviews: { branches: ["feature/*", "a..b", 7, "feature/*"] } })).toEqual({ branches: ["feature/*"], domains: [] });
    expect(branchPreviewsOf({ branchPreviews: "x" })).toEqual({ branches: [], domains: [] });
  });
  it("matches exact names and * across slashes, nothing else", () => {
    expect(branchMatches(["feature/*"], "feature/login")).toBe(true);
    expect(branchMatches(["feature/*"], "feature/a/b")).toBe(true);
    expect(branchMatches(["feature/*"], "hotfix/login")).toBe(false);
    expect(branchMatches(["*"], "anything/at/all")).toBe(true);
    expect(branchMatches(["main"], "main2")).toBe(false);
    expect(branchMatches(["release-1.2"], "release-1x2")).toBe(false);
    expect(branchMatches([], "main")).toBe(false);
  });
  it("describes the setting in plain words", () => {
    expect(describeBranchPreviews({ branches: [], domains: [] })).toMatch(/^Off/);
    expect(describeBranchPreviews({ branches: ["feature/*", "*"], domains: [] })).toBe("Every branch gets a preview at its own address");
    expect(describeBranchPreviews({ branches: ["feature/*"], domains: [] })).toContain("feature/*");
  });
});

describe("branch preview slot", () => {
  it("is stable, valid, at most 48 characters and keeps similar branches apart", () => {
    const a = branchPreviewSlot("web", "feature/Login");
    expect(a).toBe(branchPreviewSlot("web", "feature/Login"));
    expect(a.startsWith("web-b-feature-login-")).toBe(true);
    expect(SLOT_RE.test(a)).toBe(true);
    expect(branchPreviewSlot("web", "feature/login")).not.toBe(branchPreviewSlot("web", "feature-login"));
    const long = branchPreviewSlot("a-rather-long-app-slug-name", "feature/" + "x".repeat(200));
    expect(long.length).toBeLessThanOrEqual(48);
    expect(SLOT_RE.test(long)).toBe(true);
    expect(SLOT_RE.test(branchPreviewSlot("web", "___"))).toBe(true);
  });
});

describe("push decision", () => {
  it("builds a pushed branch with the first line of the commit as its title", () => {
    expect(branchPushDecision(push())).toEqual({ action: "build", installationId: "42", repositoryFullName: "acme/web", branch: "feature/login", commitSha: SHA, title: "Add login" });
  });
  it("removes a deleted branch's preview", () => {
    expect(branchPushDecision(push({ deleted: true, after: "0".repeat(40) }))).toMatchObject({ action: "remove", branch: "feature/login" });
  });
  it("ignores tags, missing installs, bad shas and junk", () => {
    expect(branchPushDecision(push({ ref: "refs/tags/v1" }))).toEqual({ action: "ignore", reason: "not_a_branch" });
    expect(branchPushDecision(push({ installation: {} }))).toEqual({ action: "ignore", reason: "not_a_push" });
    expect(branchPushDecision(push({ after: "0".repeat(40) }))).toEqual({ action: "ignore", reason: "no_commit" });
    expect(branchPushDecision(null)).toEqual({ action: "ignore", reason: "not_a_branch" });
  });
  it("strips control characters from the title", () => {
    const d = branchPushDecision(push({ head_commit: { message: "a\u0007b" } }));
    expect(d.action === "build" && d.title).toBe("a b");
  });
});

describe("when a push is skipped", () => {
  const base = { patterns: ["feature/*"], branch: "feature/login", autoDeployBranches: [] as string[], openPullRequestPreview: false, sameCommitLive: false };
  it("builds a chosen branch", () => expect(branchPreviewSkip(base)).toBeNull());
  it("skips branches not chosen, deployed by an environment, with a pull request, or already built", () => {
    expect(branchPreviewSkip({ ...base, branch: "main" })).toBe("not_chosen");
    expect(branchPreviewSkip({ ...base, patterns: ["*"], branch: "main", autoDeployBranches: ["main"] })).toBe("auto_deploys");
    expect(branchPreviewSkip({ ...base, openPullRequestPreview: true })).toBe("has_pull_request");
    expect(branchPreviewSkip({ ...base, sameCommitLive: true })).toBe("already_built");
  });
});

describe("limits", () => {
  const day = 86_400_000;
  const now = new Date("2026-12-09T12:00:00Z");
  it("retires the branches pushed to longest ago, never the one just pushed", () => {
    const live = Array.from({ length: 11 }, (_, i) => ({ slot: `s${i}`, lastPushAt: new Date(now.getTime() - i * day) }));
    expect(branchSlotsToRetire(live, "s10")).toEqual(["s9"]);
    expect(branchSlotsToRetire(live, "new")).toEqual(["s9", "s10"]);
    expect(branchSlotsToRetire(live.slice(0, 3), "new")).toEqual([]);
  });
  it("finds slots idle for more than two weeks by their newest push", () => {
    const rows = [
      { slot: "old", createdAt: new Date(now.getTime() - 20 * day) },
      { slot: "busy", createdAt: new Date(now.getTime() - 20 * day) },
      { slot: "busy", createdAt: new Date(now.getTime() - day) },
    ];
    expect(idleBranchSlots(rows, now)).toEqual(["old"]);
  });
});

describe("branch domains", () => {
  it("takes exact branches the patterns cover, one domain each, lowercased", () => {
    const r = validateBranchPreviews(["staging", "feature/*"], [{ branch: "staging", domain: " Staging.Example.com. " }, { branch: "feature/login", domain: "login.example.com" }]);
    expect(r).toEqual({ ok: true, value: { branches: ["staging", "feature/*"], domains: [{ branch: "staging", domain: "staging.example.com" }, { branch: "feature/login", domain: "login.example.com" }] } });
    if (r.ok) { expect(branchDomainOf(r.value, "staging")).toBe("staging.example.com"); expect(branchDomainOf(r.value, "main")).toBeNull(); }
  });
  it("refuses bad pairs with a reason", () => {
    expect(validateBranchPreviews(["staging"], [{ branch: "staging", domain: "not a domain" }])).toEqual({ ok: false, error: "branch_domain_invalid" });
    expect(validateBranchPreviews(["staging"], [{ branch: "feature/*", domain: "x.example.com" }])).toEqual({ ok: false, error: "branch_domain_invalid" });
    expect(validateBranchPreviews(["staging"], [{ branch: "main", domain: "x.example.com" }])).toEqual({ ok: false, error: "branch_domain_not_previewed" });
    expect(validateBranchPreviews(["*"], [{ branch: "a", domain: "x.example.com" }, { branch: "b", domain: "x.example.com" }])).toEqual({ ok: false, error: "branch_domain_repeated" });
    expect(validateBranchPreviews(["*"], [{ branch: "a", domain: "x.example.com" }, { branch: "a", domain: "y.example.com" }])).toEqual({ ok: false, error: "branch_domain_repeated" });
    expect(validateBranchPreviews(["*"], Array.from({ length: 6 }, (_, i) => ({ branch: `b${i}`, domain: `b${i}.example.com` })))).toEqual({ ok: false, error: "too_many_branch_domains" });
    expect(validateBranchPreviews(["*"], "x")).toEqual({ ok: false, error: "branch_domain_invalid" });
    expect(validateBranchPreviews([], [{ branch: "a", domain: "x.example.com" }])).toEqual({ ok: false, error: "branch_domain_not_previewed" });
  });
  it("reads saved domains back, dropping junk and branches no longer covered", () => {
    expect(branchPreviewsOf({ branchPreviews: { branches: ["staging"], domains: [{ branch: "staging", domain: "s.example.com" }, { branch: "main", domain: "m.example.com" }, { branch: "staging", domain: "t.example.com" }, "x"] } }))
      .toEqual({ branches: ["staging"], domains: [{ branch: "staging", domain: "s.example.com" }] });
  });
  it("names the domains in the description", () => {
    expect(describeBranchPreviews({ branches: ["staging"], domains: [{ branch: "staging", domain: "s.example.com" }] })).toContain("staging on s.example.com");
  });
});
