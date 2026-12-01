/**
 * Repository hardening gate (pure decision). An environment tagged `repo-hardening:on` takes no deployment
 * from a repository whose GitHub settings let code reach it without review: the deployed branch must
 * require an approving pull-request review and refuse force pushes (classic branch protection or a
 * ruleset), Actions must not allow every third-party action, and secret-scanning push protection must be
 * on. Weaker settings that still deserve attention (admins bypassing protection, non-strict status
 * checks, unrestricted pushers, unpinned actions) are reported as warnings without blocking.
 */

export const REPO_HARDENING_TAG = "repo-hardening:on";

export function repoHardeningEnabled(tags: readonly string[] | null | undefined): boolean {
  return Array.isArray(tags) && tags.includes(REPO_HARDENING_TAG);
}

/** What GitHub returned; null where a read was refused or the setting is absent. */
export interface RepoHardeningFacts {
  branch: string;
  /** GET /repos/{o}/{r}/branches/{b}/protection; null when the branch has no classic protection. */
  classic: Record<string, unknown> | null;
  /** GET /repos/{o}/{r}/rules/branches/{b}: active ruleset rules for the branch. */
  rules: Array<{ type?: unknown; parameters?: unknown }>;
  /** GET /repos/{o}/{r}/actions/permissions; null when unreadable. */
  actions: { enabled?: unknown; allowed_actions?: unknown; sha_pinning_required?: unknown } | null;
  /** security_and_analysis.secret_scanning_push_protection.status; null when not visible. */
  pushProtection: string | null;
}

export type HardeningCode =
  | "reviews_not_required" | "force_pushes_allowed" | "all_actions_allowed" | "push_protection_off"
  | "admins_can_bypass" | "branch_deletion_allowed" | "status_checks_not_required" | "status_checks_not_strict"
  | "push_not_restricted" | "actions_not_sha_pinned" | "actions_policy_unknown" | "push_protection_unknown";

export interface HardeningFinding { code: HardeningCode; blocking: boolean; message: string }

const enabled = (v: unknown): boolean => typeof v === "object" && v !== null && (v as { enabled?: unknown }).enabled === true;
const obj = (v: unknown): Record<string, unknown> | null => (typeof v === "object" && v !== null ? v as Record<string, unknown> : null);

export function evaluateRepoHardening(f: RepoHardeningFacts): HardeningFinding[] {
  const out: HardeningFinding[] = [];
  const rule = (type: string) => f.rules.find((r) => r.type === type);
  const add = (code: HardeningCode, blocking: boolean, message: string) => out.push({ code, blocking, message });

  const classicReviews = obj(f.classic?.required_pull_request_reviews);
  const rulesetReviews = obj(rule("pull_request")?.parameters);
  const reviewCount = Math.max(
    classicReviews ? (typeof classicReviews.required_approving_review_count === "number" ? classicReviews.required_approving_review_count : 1) : 0,
    rulesetReviews && typeof rulesetReviews.required_approving_review_count === "number" ? rulesetReviews.required_approving_review_count : 0,
  );
  if (reviewCount < 1) add("reviews_not_required", true, `${f.branch} doesn't require an approving pull-request review, so one person can change what ships. Require at least one approval in branch protection or a ruleset.`);

  const forceBlocked = (f.classic !== null && !enabled(f.classic.allow_force_pushes)) || Boolean(rule("non_fast_forward"));
  if (!forceBlocked) add("force_pushes_allowed", true, `${f.branch} allows force pushes, which can rewrite reviewed history. Block force pushes in branch protection or a ruleset.`);

  if (f.actions === null) add("actions_policy_unknown", false, "V19 couldn't read the repository's Actions permissions.");
  else {
    if (f.actions.enabled !== false && f.actions.allowed_actions === "all") add("all_actions_allowed", true, "GitHub Actions allows every third-party action, so a compromised action can run in your deploy workflow. Allow only GitHub-owned, verified or selected actions.");
    if (f.actions.sha_pinning_required === false) add("actions_not_sha_pinned", false, "Actions aren't required to be pinned to a full commit SHA. Turn on SHA pinning so a moved tag can't change what runs.");
  }

  if (f.pushProtection === "disabled") add("push_protection_off", true, "Secret-scanning push protection is off, so a credential can be pushed and shipped. Turn on push protection.");
  else if (f.pushProtection === null) add("push_protection_unknown", false, "V19 couldn't see whether secret-scanning push protection is on.");

  if (f.classic !== null && classicReviews && !enabled(f.classic.enforce_admins) && !rulesetReviews) add("admins_can_bypass", false, `Admins can bypass ${f.branch}'s protection. Turn on "Do not allow bypassing the above settings".`);
  const deletionBlocked = (f.classic !== null && !enabled(f.classic.allow_deletions)) || Boolean(rule("deletion"));
  if (!deletionBlocked) add("branch_deletion_allowed", false, `${f.branch} can be deleted. Block deletions in branch protection or a ruleset.`);

  const classicChecks = obj(f.classic?.required_status_checks);
  const rulesetChecks = obj(rule("required_status_checks")?.parameters);
  if (!classicChecks && !rulesetChecks) add("status_checks_not_required", false, `${f.branch} doesn't require status checks to pass before merging.`);
  else if (!(classicChecks?.strict === true || rulesetChecks?.strict_required_status_checks_policy === true)) add("status_checks_not_strict", false, `${f.branch} doesn't require branches to be up to date before merging, so a merge can skip testing against the latest code.`);

  if (!(f.classic && obj(f.classic.restrictions)) && !rule("update")) add("push_not_restricted", false, `Anyone with write access can push to ${f.branch} when its other rules pass. Restrict who can push if only automation should.`);
  return out;
}

export type RepoHardeningDecision =
  | { ok: true; warnings: HardeningFinding[] }
  | { ok: false; error: "repository_not_hardened"; branch: string; findings: HardeningFinding[]; message: string };

export function decideRepoHardeningGate(repositoryFullName: string, facts: RepoHardeningFacts): RepoHardeningDecision {
  const findings = evaluateRepoHardening(facts);
  const blocking = findings.filter((x) => x.blocking);
  if (blocking.length === 0) return { ok: true, warnings: findings };
  return {
    ok: false,
    error: "repository_not_hardened",
    branch: facts.branch,
    findings,
    message: `${repositoryFullName} isn't hardened for this environment: ${blocking.map((b) => b.code).join(", ")}. ${blocking[0].message}`,
  };
}
