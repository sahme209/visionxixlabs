/**
 * V19 merge check for pull requests on the workspace's own Forgejo / Gitea
 * server ("V19 Code"). Pure: no I/O.
 *
 * V19 posts the verdict as the commit status `v19/merge-check` on the pull
 * request's head commit. With that context required in the server's branch
 * protection, a pull request can't merge into a branch that deploys to a
 * governed environment until V19's rules for that branch are met.
 *
 * The rules come from the same deploy rules (BranchEnvironmentPolicy) that
 * gate deployments, so a change is checked once at merge time and again at
 * deploy time against one definition. Compared with a plain "required
 * reviews" setting, an approval only counts when it is on the exact head
 * commit and from someone other than the author, and a change-ticket rule
 * can be enforced before merge.
 */

import { matchesPattern } from "@/lib/releaseops/branchValidationEvaluator";

export const MERGE_CHECK_CONTEXT = "v19/merge-check" as const;

/** Forgejo commit status states V19 posts. */
export type MergeCheckState = "success" | "pending" | "failure";

export interface MergeCheckRule {
  branchPattern: string;
  environmentName: string;
  requireChangeTicket: boolean;
  requireTestsPassing: boolean;
  /** With requireTestsPassing: only these status contexts count, each must pass. */
  requiredCheckNames: readonly string[];
}

export interface MergeCheckReview {
  reviewerLogin: string;
  /** Forgejo review state: APPROVED, REQUEST_CHANGES, COMMENT, PENDING, … */
  state: string;
  /** Commit the review was left on. */
  commitId: string | null;
  /** Dismissed or stale reviews never count. */
  dismissed: boolean;
}

export interface MergeCheckStatus {
  context: string;
  /** Forgejo status: success, pending, failure, error, warning. */
  state: string;
}

export interface MergeCheckInput {
  targetBranch: string;
  headSha: string;
  authorLogin: string;
  title: string;
  body: string;
  labels: readonly string[];
  reviews: readonly MergeCheckReview[];
  statuses: readonly MergeCheckStatus[];
  /** Enabled deploy rules for this repository. Only those matching the target branch apply. */
  rules: readonly MergeCheckRule[];
}

export type MergeCheckReason =
  | "approval_missing"
  | "changes_requested"
  | "change_ticket_missing"
  | "tests_missing"
  | "tests_pending"
  | "tests_failed";

export interface MergeCheckVerdict {
  state: MergeCheckState;
  /** At most 140 characters, the limit Forgejo shows. */
  description: string;
  reasons: MergeCheckReason[];
  /** Environments whose deploy rules applied, for the audit trail. */
  environments: string[];
}

const TICKET_PATTERN = /\b(?:CHG|INC|REQ)\d{4,}\b/;
const TICKET_LABEL = /^(?:CHG|INC|REQ)\d{4,}$/;

export function hasChangeTicket(title: string, body: string, labels: readonly string[]): boolean {
  return TICKET_PATTERN.test(title) || TICKET_PATTERN.test(body) || labels.some((label) => TICKET_LABEL.test(label));
}

function clip(text: string): string {
  return text.length <= 140 ? text : `${text.slice(0, 139)}…`;
}

/** Latest review per reviewer on the head commit, ignoring the author and dismissed reviews. */
function currentReviewStates(input: MergeCheckInput): string[] {
  const latest = new Map<string, string>();
  for (const review of input.reviews) {
    if (review.dismissed || review.commitId !== input.headSha) continue;
    if (review.reviewerLogin.toLowerCase() === input.authorLogin.toLowerCase()) continue;
    const state = review.state.toUpperCase();
    if (state !== "APPROVED" && state !== "REQUEST_CHANGES") continue;
    latest.set(review.reviewerLogin.toLowerCase(), state);
  }
  return [...latest.values()];
}

function testsVerdict(statuses: readonly MergeCheckStatus[], required: readonly string[]): "passed" | "pending" | "failed" | "missing" {
  const others = statuses.filter((status) => status.context !== MERGE_CHECK_CONTEXT);
  const counted = required.length > 0 ? others.filter((status) => required.includes(status.context)) : others;
  if (counted.length === 0) return "missing";
  if (counted.some((status) => status.state === "failure" || status.state === "error")) return "failed";
  if (required.length > 0 && required.some((name) => !counted.some((status) => status.context === name))) return "pending";
  if (counted.some((status) => status.state !== "success")) return "pending";
  return "passed";
}

export function decideMergeCheck(input: MergeCheckInput): MergeCheckVerdict {
  const rules = input.rules.filter((rule) => matchesPattern(input.targetBranch, rule.branchPattern));
  const environments = [...new Set(rules.map((rule) => rule.environmentName))].sort();
  if (rules.length === 0) {
    return {
      state: "success",
      description: clip(`No V19 deploy rule covers ${input.targetBranch}; nothing to check.`),
      reasons: [],
      environments,
    };
  }

  const failures: MergeCheckReason[] = [];
  const waiting: MergeCheckReason[] = [];

  const reviews = currentReviewStates(input);
  if (reviews.includes("REQUEST_CHANGES")) failures.push("changes_requested");
  else if (!reviews.includes("APPROVED")) waiting.push("approval_missing");

  if (rules.some((rule) => rule.requireChangeTicket) && !hasChangeTicket(input.title, input.body, input.labels)) {
    failures.push("change_ticket_missing");
  }

  const testRules = rules.filter((rule) => rule.requireTestsPassing);
  if (testRules.length > 0) {
    const required = [...new Set(testRules.flatMap((rule) => rule.requiredCheckNames))];
    const tests = testsVerdict(input.statuses, required);
    if (tests === "failed") failures.push("tests_failed");
    else if (tests === "pending") waiting.push("tests_pending");
    else if (tests === "missing") waiting.push("tests_missing");
  }

  const reasons = [...failures, ...waiting];
  const scope = environments.join(", ");
  if (reasons.length === 0) {
    return { state: "success", description: clip(`Meets V19 rules for ${scope}.`), reasons, environments };
  }
  const text = reasons.map((reason) => REASON_TEXT[reason]).join("; ");
  return {
    state: failures.length > 0 ? "failure" : "pending",
    description: clip(`${scope}: ${text}.`),
    reasons,
    environments,
  };
}

export const REASON_TEXT: Record<MergeCheckReason, string> = {
  approval_missing: "needs an approval on the latest commit from someone other than the author",
  changes_requested: "a reviewer asked for changes",
  change_ticket_missing: "add a change ticket (CHG, INC or REQ number) to the title, description or a label",
  tests_missing: "no test results on the latest commit yet",
  tests_pending: "tests are still running",
  tests_failed: "tests failed",
};
