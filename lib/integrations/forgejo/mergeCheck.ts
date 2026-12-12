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
import { commitRuleFindings, MESSAGE_RULE_TEXT, type CommitEvidence, type CommitMessageRule } from "./commitRules";
import { missingDeployTargets, targetLabel, type DeploymentEvidence } from "./deployRule";
import { combineFileRules, fileRuleFindings, hasFileRules, type FileEvidence, type FileRuleSettings } from "./fileRules";
import { openSecretFindings, secretPlace, type SecretEvidence } from "./secretRule";
import { decideDependencies, type DependencyEvidence } from "./dependencyRule";
import { decideFreshness, type FreshnessEvidence } from "./upToDateRule";
import { hasNameRules, nameRuleFindings, TITLE_RULE_MUST, type TitleRule } from "./nameRules";
import { enforcedRule, rulesOfReasons, trialReasons, type TrialRule } from "./ruleTrials";
import { exceptedFor, exceptedReasons } from "./mergeExceptions";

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
  /** Approvals needed from people who didn't write the change (environment tag `merge:approvals:<n>`); 1 when left out. */
  requiredApprovals?: number;
  /** Every non-merge commit message follows this rule (environment tag `merge:commit-message:<rule>`). */
  commitMessage?: CommitMessageRule | null;
  /** Every non-merge commit's author and committer email is at one of these domains (tags `merge:author-domain:<domain>`). */
  authorDomains?: readonly string[];
  /** The pull request title follows this rule (environment tag `merge:pull-title:<rule>`). */
  titleRule?: TitleRule | null;
  /** The pull request's branch name matches one of these patterns (tags `merge:branch-name:<pattern>`). */
  branchPatterns?: readonly string[];
  /** Environment slugs (or `preview`) the head commit must have deployed to first (tags `merge:deployed:<slug>`). */
  requiredDeployments?: readonly string[];
  /** Display names of those environment slugs, for messages. */
  deployTargetNames?: Readonly<Record<string, string>>;
  /** Protected paths, blocked file types and a file size limit (tags `merge:path-block:`, `merge:ext-block:`, `merge:max-file-kb:`). */
  fileRules?: FileRuleSettings | null;
  /** Fail while any commit adds a provider credential (tag `merge:secrets-block`). */
  blockSecrets?: boolean;
  /**
   * Dependency review before merging (tag `merge:deps-review`): the environment's `dep-*` policy tags,
   * or null/left out when the rule is off. Findings the policy blocks fail the check.
   */
  dependencyPolicy?: readonly string[] | null;
  /** The pull request's branch must hold the target branch's latest commit (tag `merge:up-to-date`); the merge queue counts. */
  requireUpToDate?: boolean;
  /** V19 Code rules of this environment on trial (tags `merge:trial:<rule>`): worked out and shown, never blocking. */
  trialRules?: readonly TrialRule[];
  /** People may ask for an exception from this environment's shape rules on one pull request (tag `merge:exceptions`). */
  allowExceptions?: boolean;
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
  /** The pull request's own branch, for the branch name rule. Unknown never passes that rule. */
  headBranch?: string | null;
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
  /** Approved exceptions for this head commit: environment name → rules excepted there (lib/integrations/forgejo/mergeExceptions.ts). */
  exceptions?: Readonly<Record<string, readonly TrialRule[]>>;
  /** Review conversations, read when a matching rule requires them resolved. Missing or incomplete never passes. */
  conversations?: { complete: boolean; unresolved: number } | null;
  /** The pull request's commits, read when a matching rule checks messages or authors. Missing or incomplete never passes. */
  commits?: CommitEvidence | null;
  /** Where the head commit succeeded, read when a matching rule requires deploys first. Missing or incomplete never passes. */
  deployments?: DeploymentEvidence | null;
  /** The pull request's changed files, read when a matching rule has file rules. Missing or incomplete never passes. */
  files?: FileEvidence | null;
  /** Credentials the pull request's commits add, read when a matching rule blocks secrets. Missing or incomplete never passes. */
  secrets?: SecretEvidence | null;
  /** The lockfile review of the pull request, read when a matching rule reviews dependencies. Missing or incomplete never passes. */
  dependencies?: DependencyEvidence | null;
  /** How far the branch is behind its target, read when a matching rule requires it up to date. Missing or incomplete never passes. */
  freshness?: FreshnessEvidence | null;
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
  | "conversations_unverifiable"
  | "approvals_short"
  | "commit_message_rule"
  | "commit_author_domain"
  | "commits_unverifiable"
  | "pull_title_rule"
  | "branch_name_rule"
  | "branch_name_unverifiable"
  | "deployment_missing"
  | "deployments_unverifiable"
  | "file_path_protected"
  | "file_type_blocked"
  | "file_too_large"
  | "files_unverifiable"
  | "secret_in_change"
  | "secrets_unverifiable"
  | "dependency_blocked"
  | "dependencies_unverifiable"
  | "branch_behind"
  | "freshness_unverifiable";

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
  /** With an approval count above 1: independent approvals counted on the server, and how many are needed. */
  approvals?: { counted: number; required: number };
  /** Short shas of commits whose message breaks the commit message rule (at most 20). */
  commitsBreakingMessageRule?: string[];
  /** "short-sha email" of commits by authors outside the allowed domains (at most 20). */
  commitsOutsideDomains?: string[];
  /** Branch name patterns the pull request's branch matches none of (one environment's list each). */
  branchPatternsMissed?: string[][];
  /** Targets (environment slugs or `preview`) the head commit still has to deploy to. */
  deploymentsMissing?: string[];
  /** Changed files under a protected path (at most 20). */
  filesProtected?: string[];
  /** Added or changed files of a blocked type (at most 20). */
  filesBlockedType?: string[];
  /** "path (size)" of added or changed files over the size limit (at most 20). */
  filesTooLarge?: string[];
  /** Where a credential was added and nobody allowed it: kind, file:line and commit (at most 20). Never the value. */
  secretsFound?: string[];
  /** Lockfile findings the environment's policy blocks: rule, package, version and file (at most 20). */
  dependenciesBlocked?: string[];
  /** Lockfiles V19 couldn't check, with why (at most 10). */
  dependenciesNotChecked?: string[];
  /** Commits on the target branch the pull request's branch doesn't have yet. */
  behindBy?: number;
  /**
   * Present when a rule is on trial: what the rules on trial would have added (they never change the state).
   * The detail lists above then also describe those findings.
   */
  trial?: { reasons: MergeCheckReason[]; rules: TrialRule[] };
  /** What approved exceptions for this head commit let through: the findings and the rules they belong to. */
  excepted?: { reasons: MergeCheckReason[]; rules: TrialRule[] };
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

/**
 * The merge check. Rules on trial are worked out with everything else, but only
 * the enforced rules decide the state; what the trial rules would have added is
 * reported in `trial`.
 */
export function decideMergeCheck(input: MergeCheckInput): MergeCheckVerdict {
  const anyTrial = input.rules.some((rule) => (rule.trialRules ?? []).length > 0);
  const anyException = input.rules.some((rule) => exceptedFor(rule, input.exceptions).length > 0);
  if (!anyTrial && !anyException) return decideRules(input);
  const full = decideRules(input);
  const afterTrial = anyTrial ? decideRules({ ...input, rules: input.rules.map((rule) => enforcedRule(rule)) }) : full;
  const enforced = anyException ? decideRules({ ...input, rules: input.rules.map((rule) => enforcedRule(rule, exceptedFor(rule, input.exceptions))) }) : afterTrial;
  const trial = trialReasons(full.reasons, afterTrial.reasons);
  const excepted = exceptedReasons(afterTrial.reasons, enforced.reasons);
  // The enforced verdict decides; the full one only lends the details of what trial and excepted rules found.
  return {
    ...full,
    ...enforced,
    ...(anyTrial ? { trial: { reasons: trial, rules: rulesOfReasons(trial) } } : {}),
    ...(anyException ? { excepted: { reasons: excepted, rules: rulesOfReasons(excepted) } } : {}),
  };
}

function decideRules(input: MergeCheckInput): MergeCheckVerdict {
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
  // An approval given in V19 already needs this many approvers (the request asks for at least the same count).
  const requiredApprovals = Math.max(1, ...rules.map((rule) => rule.requiredApprovals ?? 1));
  let approvedIn: "server" | "v19" | undefined;
  if (reviews.includes("REQUEST_CHANGES")) failures.push("changes_requested");
  else if (approvers.size >= requiredApprovals) approvedIn = "server";
  else if (approvedInV19) approvedIn = "v19";
  else if (approvers.size > 0) waiting.push("approvals_short");
  else if (ignoredApprovals.length > 0) waiting.push("approval_from_contributor");
  else if (!failures.includes("contributors_unverifiable")) waiting.push("approval_missing");
  const approvals = requiredApprovals > 1 ? { counted: approvers.size, required: requiredApprovals } : undefined;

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

  const messageRule = rules.map((rule) => rule.commitMessage ?? null).find((rule) => rule !== null) ?? null;
  const domains = [...new Set(rules.flatMap((rule) => rule.authorDomains ?? []))].sort();
  let commitsBreakingMessageRule: string[] | undefined;
  let commitsOutsideDomains: string[] | undefined;
  if (messageRule || domains.length > 0) {
    const commits = input.commits;
    if (!commits || !commits.complete) failures.push("commits_unverifiable");
    else {
      const findings = commitRuleFindings(commits.commits, { message: messageRule, domains });
      if (findings.badMessages.length > 0) { failures.push("commit_message_rule"); commitsBreakingMessageRule = findings.badMessages; }
      if (findings.badAuthors.length > 0) { failures.push("commit_author_domain"); commitsOutsideDomains = findings.badAuthors; }
    }
  }

  const nameSettings = rules.map((rule) => ({ title: rule.titleRule ?? null, branches: [...(rule.branchPatterns ?? [])] }));
  let titleBreaks: TitleRule[] = [];
  let branchPatternsMissed: string[][] | undefined;
  if (nameSettings.some(hasNameRules)) {
    const findings = nameRuleFindings(nameSettings, { title: input.title, headBranch: input.headBranch });
    if (findings.titleBreaks.length > 0) { failures.push("pull_title_rule"); titleBreaks = findings.titleBreaks; }
    if (findings.branchUnknown) failures.push("branch_name_unverifiable");
    else if (findings.branchMisses.length > 0) { failures.push("branch_name_rule"); branchPatternsMissed = findings.branchMisses; }
  }

  const deployTargets = [...new Set(rules.flatMap((rule) => rule.requiredDeployments ?? []))];
  const deployNames = Object.assign({}, ...rules.map((rule) => rule.deployTargetNames ?? {})) as Record<string, string>;
  let deploymentsMissing: string[] | undefined;
  if (deployTargets.length > 0) {
    const missing = missingDeployTargets(deployTargets, input.deployments);
    if (missing === null) failures.push("deployments_unverifiable");
    else if (missing.length > 0) { waiting.push("deployment_missing"); deploymentsMissing = missing; }
  }

  const fileRules = combineFileRules(rules.map((rule) => rule.fileRules ?? { paths: [], extensions: [], maxFileKb: null }));
  let filesProtected: string[] | undefined;
  let filesBlockedType: string[] | undefined;
  let filesTooLarge: string[] | undefined;
  if (hasFileRules(fileRules)) {
    const files = input.files;
    if (!files || !files.complete) failures.push("files_unverifiable");
    else {
      const findings = fileRuleFindings(files.files, fileRules);
      if (findings.protectedPaths.length > 0) { failures.push("file_path_protected"); filesProtected = findings.protectedPaths; }
      if (findings.blockedTypes.length > 0) { failures.push("file_type_blocked"); filesBlockedType = findings.blockedTypes; }
      if (findings.tooLarge.length > 0) { failures.push("file_too_large"); filesTooLarge = findings.tooLarge; }
      if (findings.sizeMissing) failures.push("files_unverifiable");
    }
  }

  let secretsFound: string[] | undefined;
  if (rules.some((rule) => rule.blockSecrets)) {
    const secrets = input.secrets;
    if (!secrets || !secrets.complete) failures.push("secrets_unverifiable");
    else {
      const open = openSecretFindings(secrets);
      if (open.length > 0) { failures.push("secret_in_change"); secretsFound = open.slice(0, 20).map(secretPlace); }
    }
  }

  let dependenciesBlocked: string[] | undefined;
  let dependenciesNotChecked: string[] | undefined;
  if (rules.some((rule) => Array.isArray(rule.dependencyPolicy))) {
    const decision = decideDependencies(input.dependencies);
    if (decision.unverifiable) { failures.push("dependencies_unverifiable"); if (decision.notChecked.length) dependenciesNotChecked = decision.notChecked; }
    if (decision.blocked.length > 0) { failures.push("dependency_blocked"); dependenciesBlocked = decision.blocked; }
  }

  let behindBy: number | undefined;
  if (rules.some((rule) => rule.requireUpToDate)) {
    const decision = decideFreshness(input.freshness);
    if (decision === "unverifiable") failures.push("freshness_unverifiable");
    else if (decision === "behind") { waiting.push("branch_behind"); behindBy = input.freshness?.behind; }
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
  const extra = {
    ...(approvals ? { approvals } : {}),
    ...(commitsBreakingMessageRule ? { commitsBreakingMessageRule } : {}),
    ...(commitsOutsideDomains ? { commitsOutsideDomains } : {}),
    ...(branchPatternsMissed ? { branchPatternsMissed } : {}),
    ...(deploymentsMissing ? { deploymentsMissing } : {}),
    ...(filesProtected ? { filesProtected } : {}),
    ...(filesBlockedType ? { filesBlockedType } : {}),
    ...(filesTooLarge ? { filesTooLarge } : {}),
    ...(secretsFound ? { secretsFound } : {}),
    ...(dependenciesBlocked ? { dependenciesBlocked } : {}),
    ...(dependenciesNotChecked ? { dependenciesNotChecked } : {}),
    ...(behindBy !== undefined ? { behindBy } : {}),
  };
  if (reasons.length === 0) {
    return { state: "success", description: clip(`Meets V19 rules for ${scope}.`), reasons, environments, ...(approvedIn ? { approvedIn } : {}), ...(ignoredApprovals.length ? { ignoredApprovals } : {}), ...extra };
  }
  const text = reasons.map((reason) => reason === "approvals_short" && approvals
    ? `has ${approvals.counted} of ${approvals.required} approvals from people who didn't write it`
    : reason === "commit_message_rule" && messageRule
      ? `${commitsBreakingMessageRule?.length ?? 0} commit(s) break the rule that every commit message ${MESSAGE_RULE_TEXT[messageRule]}`
      : reason === "pull_title_rule" && titleBreaks.length > 0
        ? `the title must ${titleBreaks.map((rule) => TITLE_RULE_MUST[rule]).join(" and ")}`
      : reason === "branch_name_rule" && branchPatternsMissed
        ? `branch ${input.headBranch} doesn't match ${branchPatternsMissed.map((list) => list.join(" or ")).join(", nor ")}`
      : reason === "deployment_missing" && deploymentsMissing
        ? `the latest commit hasn't deployed to ${deploymentsMissing.map((target) => targetLabel(target, deployNames)).join(", ")} yet`
        : reason === "file_path_protected" && filesProtected
          ? `changes a protected path (${namedFiles(filesProtected)})`
          : reason === "file_type_blocked" && filesBlockedType
            ? `adds a blocked file type (${namedFiles(filesBlockedType)})`
            : reason === "file_too_large" && filesTooLarge && fileRules.maxFileKb !== null
              ? `a file is over ${sizeLimitText(fileRules.maxFileKb)} (${namedFiles(filesTooLarge)})`
              : reason === "secret_in_change" && secretsFound
                ? `a commit adds a credential (${namedFiles(secretsFound)})`
                : reason === "dependency_blocked" && dependenciesBlocked
                  ? `the dependency policy blocks ${namedFiles(dependenciesBlocked)}`
                  : reason === "branch_behind" && behindBy !== undefined
                    ? `${behindBy} commit(s) behind ${input.targetBranch}; update the branch or use the merge queue`
                    : REASON_TEXT[reason]).join("; ");
  return {
    state: failures.length > 0 ? "failure" : "pending",
    description: clip(`${scope}: ${text}.`),
    reasons,
    environments,
    ...(approvedIn ? { approvedIn } : {}),
    ...(filesWaitingForOwners ? { filesWaitingForOwners } : {}),
    ...(ignoredApprovals.length ? { ignoredApprovals } : {}),
    ...extra,
  };
}

function namedFiles(files: readonly string[]): string {
  return files.length === 1 ? files[0]! : `${files[0]} and ${files.length - 1} more`;
}

function sizeLimitText(kb: number): string {
  return kb >= 1024 && kb % 1024 === 0 ? `${kb / 1024} MB` : `${kb} KB`;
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
  approvals_short: "needs more approvals from people who didn't write or commit any of it",
  commit_message_rule: "a commit message doesn't follow the rule",
  commit_author_domain: "a commit's author or committer email is outside the allowed domains",
  commits_unverifiable: "V19 couldn't read every commit to check the commit rules",
  pull_title_rule: "the pull request title doesn't follow the rule",
  branch_name_rule: "the pull request's branch name doesn't match the allowed patterns",
  branch_name_unverifiable: "V19 doesn't know the pull request's branch name to check it",
  deployment_missing: "the latest commit hasn't deployed where the rule says yet",
  deployments_unverifiable: "V19 couldn't read where the latest commit deployed",
  file_path_protected: "changes a protected path",
  file_type_blocked: "adds or changes a blocked file type",
  file_too_large: "a file is over the size limit",
  files_unverifiable: "V19 couldn't read every changed file to check the file rules",
  secret_in_change: "a commit adds a credential; remove it from the branch's history and revoke it",
  secrets_unverifiable: "V19 couldn't read every commit to check for credentials",
  dependency_blocked: "the environment's dependency policy blocks a lockfile change",
  dependencies_unverifiable: "V19 couldn't check every lockfile the pull request changes",
  branch_behind: "the branch is behind its target; update the branch or use the merge queue",
  freshness_unverifiable: "V19 couldn't compare the branch with its target",
};
