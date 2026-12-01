import { describe, expect, it } from "vitest";
import { decideRepoHardeningGate, evaluateRepoHardening, repoHardeningEnabled, type RepoHardeningFacts } from "../repoHardeningGate";

const hardened: RepoHardeningFacts = {
  branch: "main",
  classic: {
    required_pull_request_reviews: { required_approving_review_count: 2 },
    required_status_checks: { strict: true, contexts: ["ci"] },
    enforce_admins: { enabled: true },
    allow_force_pushes: { enabled: false },
    allow_deletions: { enabled: false },
    restrictions: { users: [], teams: [], apps: [{ slug: "release-bot" }] },
  },
  rules: [],
  actions: { enabled: true, allowed_actions: "selected", sha_pinning_required: true },
  pushProtection: "enabled",
};
const codes = (f: RepoHardeningFacts) => evaluateRepoHardening(f).map((x) => `${x.code}${x.blocking ? "!" : ""}`);

describe("repository hardening", () => {
  it("is on only with the tag", () => {
    expect(repoHardeningEnabled(["repo-hardening:on"])).toBe(true);
    expect(repoHardeningEnabled([])).toBe(false);
  });

  it("finds nothing on a hardened branch", () => {
    expect(codes(hardened)).toEqual([]);
    expect(decideRepoHardeningGate("acme/api", hardened)).toEqual({ ok: true, warnings: [] });
  });

  it("accepts rulesets in place of classic protection", () => {
    const f: RepoHardeningFacts = { ...hardened, classic: null, rules: [
      { type: "pull_request", parameters: { required_approving_review_count: 1 } },
      { type: "non_fast_forward" }, { type: "deletion" }, { type: "update" },
      { type: "required_status_checks", parameters: { strict_required_status_checks_policy: true } },
    ] };
    expect(codes(f)).toEqual([]);
  });

  it("blocks an unprotected branch, every action allowed and push protection off", () => {
    const f: RepoHardeningFacts = { branch: "main", classic: null, rules: [], actions: { enabled: true, allowed_actions: "all", sha_pinning_required: false }, pushProtection: "disabled" };
    expect(codes(f)).toEqual(["reviews_not_required!", "force_pushes_allowed!", "all_actions_allowed!", "actions_not_sha_pinned", "push_protection_off!", "branch_deletion_allowed", "status_checks_not_required", "push_not_restricted"]);
    const d = decideRepoHardeningGate("acme/api", f);
    expect(d.ok).toBe(false);
    if (d.ok) return;
    expect(d.error).toBe("repository_not_hardened");
    expect(d.message).toMatch(/^acme\/api isn't hardened for this environment: reviews_not_required, force_pushes_allowed, all_actions_allowed, push_protection_off\. main doesn't require/);
  });

  it("treats zero required approvals as no review, and warns on weaker settings without blocking", () => {
    const f: RepoHardeningFacts = { ...hardened, classic: { ...hardened.classic, required_pull_request_reviews: { required_approving_review_count: 0 }, enforce_admins: { enabled: false }, required_status_checks: { strict: false, contexts: ["ci"] }, restrictions: null }, actions: null, pushProtection: null };
    expect(codes(f)).toEqual(["reviews_not_required!", "actions_policy_unknown", "push_protection_unknown", "admins_can_bypass", "status_checks_not_strict", "push_not_restricted"]);
    const warnOnly: RepoHardeningFacts = { ...f, classic: { ...f.classic, required_pull_request_reviews: { required_approving_review_count: 1 } } };
    const d = decideRepoHardeningGate("acme/api", warnOnly);
    expect(d.ok && d.warnings.map((w) => w.code)).toEqual(["actions_policy_unknown", "push_protection_unknown", "admins_can_bypass", "status_checks_not_strict", "push_not_restricted"]);
  });
});
