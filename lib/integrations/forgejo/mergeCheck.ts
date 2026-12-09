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
 *
 * Separation of duties goes further than "not the author": an approval from
 * anyone who wrote or committed a commit in the pull request doesn't count
 * either, so someone who pushed a commit onto a colleague's branch can't then
 * approve it. When V19 can't read the full list of commits it fails closed.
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
  /** Every changed file that CODEOWNERS assigns needs an approval from one of its owners. */
  requireCodeOwners?: boolean;
  /** Every review conversation on the pull request's diff lines must be resolved (environment tag `merge:conversations-resolved`). */
  requireResolvedConversations?: boolean;
}

/** What the client read for code owners. Only needed when a matching rule requires them. */
export interface CodeOwnersEvidence {
  /** A CODEOWNERS file exists on the target branch. */
  fileFound: boolean;
  /** False when V19 could not read every changed file or resolve every team; then nothing is assumed. */
  complete: boolean;
  /** Changed files with their owners, already resolved to user logins (teams expanded), lower case. */
  files: ReadonlyArray<{ path: string; owners: readonly string[] }>;
}

/** Who wrote or committed the pull request's commits. */
export interface ContributorEvidence {
  /** False when V19 couldn't read every commit; then no approval is trusted. */
  complete: boolean;
  /** Server logins of commit authors and committers, lower case. */
  logins: readonly string[];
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
  codeOwners?: CodeOwnersEvidence | null;
  /** Commit authors and committers. Left out, only the pull request's author is excluded from approving. */
  contributors?: ContributorEvidence | null;
  /**
   * Environments whose merge approval was given inside V19 for this exact head
   * commit, by someone other than the requester and the pull request's author.
   */
  v19ApprovedEnvironments?: readonly string[];
  /** Review conversations, read when a matching rule requires them resolved. Missing or incomplete never passes. */
  conversations?: { complete: boolean; unresolved: number } | null;
}

export type MergeCheckReason =
  | "approval_missing"
  | "approval_from_contributor"
  | "contributors_unverifiable"
  | "changes_requested"
  | "change_ticket_missing"
  | "tests_missing"
  | "tests_pending"
  | "tests_failed"
  | "code_owner_approval_missing"
  | "code_owners_file_missing"
  | "code_owners_unverifiable"
  | "conversations_unresolved"
  | "conversations_unverifiable";

export interface MergeCheckVerdict {
  state: MergeCheckState;
  /** At most 140 characters, the limit Forgejo shows. */
  description: string;
  reasons: MergeCheckReason[];
  /** Environments whose deploy rules applied, for the audit trail. */
  environments: string[];
  /** Where the approval came from, when there is one. */
  approvedIn?: "server" | "v19";
  /** Changed files still waiting for a code owner (at most 20), for the cockpit and the audit trail. */
  filesWaitingForOwners?: string[];
  /** Server reviewers whose approval didn't count because they wrote or committed part of the change. */
  ignoredApprovals?: string[];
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
function currentReviewStates(input: MergeCheckInput): Map<string, string> {
  const latest = new Map<string, string>();
  for (const review of input.reviews) {
    if (review.dismissed || review.commitId !== input.headSha) continue;
    if (review.reviewerLogin.toLowerCase() === input.authorLogin.toLowerCase()) continue;
    const state = review.state.toUpperCase();
    if (state !== "APPROVED" && state !== "REQUEST_CHANGES") continue;
    latest.set(review.reviewerLogin.toLowerCase(), state);
  }
  return latest;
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

  const latest = currentReviewStates(input);
  const reviews = [...latest.values()];
  const contributors = new Set((input.contributors?.logins ?? []).map((login) => login.toLowerCase()));
  const approvedBy = [...latest].filter(([, state]) => state === "APPROVED").map(([login]) => login);
  const ignoredApprovals = approvedBy.filter((login) => contributors.has(login));
  const approvers = new Set(input.contributors && !input.contributors.complete ? [] : approvedBy.filter((login) => !contributors.has(login)));
  if (input.contributors && !input.contributors.complete) failures.push("contributors_unverifiable");
  const approvedInV19 = environments.length > 0
    && environments.every((environment) => (input.v19ApprovedEnvironments ?? []).includes(environment));
  let approvedIn: "server" | "v19" | undefined;
  if (reviews.includes("REQUEST_CHANGES")) failures.push("changes_requested");
  else if (approvers.size > 0) approvedIn = "server";
  else if (approvedInV19) approvedIn = "v19";
  else if (ignoredApprovals.length > 0) waiting.push("approval_from_contributor");
  else if (!failures.includes("contributors_unverifiable")) waiting.push("approval_missing");

  let filesWaitingForOwners: string[] | undefined;
  if (rules.some((rule) => rule.requireCodeOwners)) {
    const owners = input.codeOwners;
    if (!owners || !owners.complete) failures.push("code_owners_unverifiable");
    else if (!owners.fileFound) failures.push("code_owners_file_missing");
    else {
      const waitingFiles = owners.files
        .filter((file) => file.owners.length > 0 && !file.owners.some((owner) => approvers.has(owner.toLowerCase())))
        .map((file) => file.path);
      if (waitingFiles.length > 0) {
        waiting.push("code_owner_approval_missing");
        filesWaitingForOwners = waitingFiles.slice(0, 20);
      }
    }
  }

  if (rules.some((rule) => rule.requireChangeTicket) && !hasChangeTicket(input.title, input.body, input.labels)) {
    failures.push("change_ticket_missing");
  }

  if (rules.some((rule) => rule.requireResolvedConversations)) {
    const conversations = input.conversations;
    if (!conversations || !conversations.complete) failures.push("conversations_unverifiable");
    else if (conversations.unresolved > 0) waiting.push("conversations_unresolved");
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
    return { state: "success", description: clip(`Meets V19 rules for ${scope}.`), reasons, environments, ...(approvedIn ? { approvedIn } : {}), ...(ignoredApprovals.length ? { ignoredApprovals } : {}) };
  }
  const text = reasons.map((reason) => REASON_TEXT[reason]).join("; ");
  return {
    state: failures.length > 0 ? "failure" : "pending",
    description: clip(`${scope}: ${text}.`),
    reasons,
    environments,
    ...(approvedIn ? { approvedIn } : {}),
    ...(filesWaitingForOwners ? { filesWaitingForOwners } : {}),
    ...(ignoredApprovals.length ? { ignoredApprovals } : {}),
  };
}

export const REASON_TEXT: Record<MergeCheckReason, string> = {
  approval_missing: "needs an approval on the latest commit from someone other than the author",
  approval_from_contributor: "approvals from people who wrote or committed commits in it don't count; needs someone else",
  contributors_unverifiable: "V19 couldn't read every commit to check who wrote it",
  changes_requested: "a reviewer asked for changes",
  change_ticket_missing: "add a change ticket (CHG, INC or REQ number) to the title, description or a label",
  tests_missing: "no test results on the latest commit yet",
  tests_pending: "tests are still running",
  tests_failed: "tests failed",
  code_owner_approval_missing: "changed files need an approval from their code owners",
  code_owners_file_missing: "the rule needs code owners but the target branch has no CODEOWNERS file",
  code_owners_unverifiable: "V19 couldn't check every changed file against CODEOWNERS",
  conversations_unresolved: "resolve every review conversation",
  conversations_unverifiable: "V19 couldn't read every review conversation",
};
