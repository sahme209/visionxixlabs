/** The merge-check checklist shown on a V19 Code pull request. Pure. */

import { matchesPattern } from "@/lib/releaseops/branchValidationEvaluator";
import { MESSAGE_RULE_TEXT, type CommitMessageRule } from "./commitRules";
import { targetLabel } from "./deployRule";
import { TITLE_RULE_MUST, TITLE_RULE_TEXT, type TitleRule } from "./nameRules";
import { combineFileRules, fileRulesLine, hasFileRules } from "./fileRules";
import { REASON_TEXT, type MergeCheckReason, type MergeCheckRule, type MergeCheckVerdict } from "./mergeCheck";
import { enforcedRule, REASON_TRIAL_RULE, trialOnlyRules, type TrialRule } from "./ruleTrials";

/** `trial`: the line comes from a rule on trial, so whatever it says doesn't block the merge. */
export type Requirement = { label: string; state: "ok" | "waiting" | "failed"; detail: string; trial?: boolean; /** An approved exception for this head commit lets this finding through. */ excepted?: boolean };

/** Checklist lines that belong to a rule that can be on trial. Review is always enforced, so only its approval count can be. */
const LINE_RULE: Record<string, TrialRule> = {
  Conversations: "conversations",
  Commits: "commits",
  "Commit messages": "commits",
  "Commit authors": "commits",
  Title: "names",
  "Branch name": "names",
  Deploys: "deployed",
  Files: "files",
  Secrets: "secrets",
  Dependencies: "dependencies",
  "Up to date": "up-to-date",
};

/** Marks the lines that come from rules on trial: lines of a rule only on trial, and findings only a trial rule made. */
function markTrials(items: Requirement[], applying: readonly MergeCheckRule[], verdict: MergeCheckVerdict): Requirement[] {
  const onlyTrial = new Set(trialOnlyRules(applying));
  const trialReasons = verdict.trial?.reasons ?? [];
  if (onlyTrial.size === 0 && trialReasons.length === 0) return items;
  const lineRuleOf = (label: string): TrialRule | undefined => (label === "Review" ? "approvals" : LINE_RULE[label]);
  return items.map((item) => {
    const rule = lineRuleOf(item.label);
    if (!rule) return item;
    const wholeRuleOnTrial = item.label !== "Review" && onlyTrial.has(rule);
    const findingOnlyOnTrial = item.state !== "ok"
      && trialReasons.some((reason) => REASON_TRIAL_RULE[reason] === rule)
      && !verdict.reasons.some((reason) => REASON_TRIAL_RULE[reason] === rule || (item.label === "Review" && REASON_TRIAL_RULE[reason] === undefined && REVIEW_REASONS.includes(reason)));
    return wholeRuleOnTrial || findingOnlyOnTrial ? { ...item, trial: true } : item;
  });
}

/** Marks the lines an approved exception lets through: the finding is the excepted rule's, and nothing else of that rule still holds. */
function markExceptions(items: Requirement[], verdict: MergeCheckVerdict): Requirement[] {
  const rules = new Set(verdict.excepted?.rules ?? []);
  if (rules.size === 0) return items;
  return items.map((item) => {
    const rule = LINE_RULE[item.label];
    if (!rule || !rules.has(rule) || item.state === "ok" || item.trial) return item;
    return verdict.reasons.some((reason) => REASON_TRIAL_RULE[reason] === rule) ? item : { ...item, excepted: true };
  });
}

const REVIEW_REASONS: readonly MergeCheckReason[] = ["contributors_unverifiable", "changes_requested", "approval_from_contributor", "approval_missing"];

/** The checklist under "Merge check": one line per rule that applies, with what is still missing. */
export function requirementsFor(data: { rules: readonly MergeCheckRule[]; verdict: MergeCheckVerdict | null; environments: readonly string[] }): Requirement[] {
  const verdict = data.verdict;
  if (!verdict || data.environments.length === 0) return [];
  const applying = data.rules.filter((rule) => data.environments.includes(rule.environmentName));
  // Findings of rules on trial are listed too, marked as trial below.
  const found = [...verdict.reasons, ...(verdict.trial?.reasons ?? []), ...(verdict.excepted?.reasons ?? [])];
  const has = (reason: MergeCheckReason) => found.includes(reason);
  const items: Requirement[] = [];
  items.push(has("contributors_unverifiable")
    ? { label: "Review", state: "failed", detail: REASON_TEXT.contributors_unverifiable }
    : has("changes_requested")
    ? { label: "Review", state: "failed", detail: REASON_TEXT.changes_requested }
    : has("approvals_short")
      ? { label: "Review", state: "waiting", detail: `Has ${verdict.approvals?.counted ?? 0} of ${verdict.approvals?.required ?? 2} approvals on the latest commit from people who didn't write or commit any of it` }
    : has("approval_from_contributor")
      ? { label: "Review", state: "waiting", detail: `${(verdict.ignoredApprovals ?? []).join(", ") || "The approver"} wrote or committed part of this change, so that approval doesn't count. Needs someone else, on the server or in V19` }
    : has("approval_missing")
      ? { label: "Review", state: "waiting", detail: "Needs an approval on the latest commit from someone who didn't write or commit any of it, on the server or in V19" }
      : { label: "Review", state: "ok", detail: verdict.approvedIn === "v19" ? "Approved in V19 for every environment" : verdict.approvals ? `${verdict.approvals.counted} approvals on the latest commit (${verdict.approvals.required} needed)` : "Approved on the latest commit" });
  if (applying.some((rule) => rule.requireCodeOwners)) {
    items.push(has("code_owners_unverifiable") ? { label: "Code owners", state: "failed", detail: REASON_TEXT.code_owners_unverifiable }
      : has("code_owners_file_missing") ? { label: "Code owners", state: "failed", detail: REASON_TEXT.code_owners_file_missing }
      : has("code_owner_approval_missing") ? { label: "Code owners", state: "waiting", detail: `${verdict.filesWaitingForOwners?.length ?? 0} file(s) still need their owner's approval` }
      : { label: "Code owners", state: "ok", detail: "Every owned file is approved by an owner" });
  }
  if (applying.some((rule) => rule.requireResolvedConversations)) {
    items.push(has("conversations_unverifiable") ? { label: "Conversations", state: "failed", detail: "V19 couldn't read every review conversation, so this doesn't pass" }
      : has("conversations_unresolved") ? { label: "Conversations", state: "waiting", detail: "Resolve every review conversation on the diff, on the server or in V19" }
      : { label: "Conversations", state: "ok", detail: "Every review conversation is resolved" });
  }
  const messageRule = applying.map((rule) => rule.commitMessage ?? null).find((rule): rule is CommitMessageRule => rule !== null);
  const domains = [...new Set(applying.flatMap((rule) => rule.authorDomains ?? []))].sort();
  if (messageRule || domains.length > 0) {
    if (has("commits_unverifiable")) items.push({ label: "Commits", state: "failed", detail: "V19 couldn't read every commit, so the commit rules don't pass" });
    else {
      if (messageRule) items.push(has("commit_message_rule")
        ? { label: "Commit messages", state: "failed", detail: `Every commit message ${MESSAGE_RULE_TEXT[messageRule]}. Not yet: ${(verdict.commitsBreakingMessageRule ?? []).join(", ")}` }
        : { label: "Commit messages", state: "ok", detail: `Every commit message ${MESSAGE_RULE_TEXT[messageRule]}` });
      if (domains.length > 0) items.push(has("commit_author_domain")
        ? { label: "Commit authors", state: "failed", detail: `Authors and committers must use ${domains.join(", ")}. Not yet: ${(verdict.commitsOutsideDomains ?? []).join(", ")}` }
        : { label: "Commit authors", state: "ok", detail: `Every author and committer uses ${domains.join(", ")}` });
    }
  }
  const titleRules = [...new Set(applying.map((rule) => rule.titleRule ?? null).filter((rule): rule is TitleRule => rule !== null))].sort();
  if (titleRules.length > 0) {
    const wanted = titleRules.map((rule) => TITLE_RULE_TEXT[rule]).join(" and ");
    items.push(has("pull_title_rule")
      ? { label: "Title", state: "failed", detail: `The title must ${titleRules.map((rule) => TITLE_RULE_MUST[rule]).join(" and ")}. Edit the title; V19 checks again within 5 minutes` }
      : { label: "Title", state: "ok", detail: `The title ${wanted}` });
  }
  const branchLists = applying.map((rule) => [...(rule.branchPatterns ?? [])]).filter((list) => list.length > 0);
  if (branchLists.length > 0) {
    const allowed = branchLists.map((list) => list.join(" or ")).join("; and ");
    items.push(has("branch_name_unverifiable") ? { label: "Branch name", state: "failed", detail: REASON_TEXT.branch_name_unverifiable }
      : has("branch_name_rule") ? { label: "Branch name", state: "failed", detail: `The branch name must match ${(verdict.branchPatternsMissed ?? branchLists).map((list) => list.join(" or ")).join("; and ")}. A branch can't be renamed on an open pull request: push it under a matching name and open a new one` }
      : { label: "Branch name", state: "ok", detail: `The branch name matches ${allowed}` });
  }
  const deployTargets = [...new Set(applying.flatMap((rule) => rule.requiredDeployments ?? []))];
  if (deployTargets.length > 0) {
    const names = Object.assign({}, ...applying.map((rule) => rule.deployTargetNames ?? {})) as Record<string, string>;
    const label = (targets: readonly string[]) => targets.map((target) => targetLabel(target, names)).join(", ");
    items.push(has("deployments_unverifiable") ? { label: "Deploys", state: "failed", detail: "V19 couldn't read where the latest commit deployed, so this doesn't pass" }
      : has("deployment_missing") ? { label: "Deploys", state: "waiting", detail: `The latest commit must deploy successfully to ${label(verdict.deploymentsMissing ?? deployTargets)} first` }
      : { label: "Deploys", state: "ok", detail: `The latest commit deployed successfully to ${label(deployTargets)}` });
  }
  const fileRules = combineFileRules(applying.map((rule) => rule.fileRules ?? { paths: [], extensions: [], maxFileKb: null }));
  if (hasFileRules(fileRules)) {
    if (has("files_unverifiable")) items.push({ label: "Files", state: "failed", detail: REASON_TEXT.files_unverifiable });
    else {
      const broken = [
        ...(verdict.filesProtected?.length ? [`protected path: ${verdict.filesProtected.join(", ")}`] : []),
        ...(verdict.filesBlockedType?.length ? [`blocked type: ${verdict.filesBlockedType.join(", ")}`] : []),
        ...(verdict.filesTooLarge?.length ? [`too large: ${verdict.filesTooLarge.join(", ")}`] : []),
      ];
      items.push(broken.length > 0
        ? { label: "Files", state: "failed", detail: `Breaks the file rules (${fileRulesLine(fileRules)}). ${broken.join("; ")}` }
        : { label: "Files", state: "ok", detail: `Every changed file follows the file rules (${fileRulesLine(fileRules)})` });
    }
  }
  if (applying.some((rule) => rule.blockSecrets)) {
    items.push(has("secrets_unverifiable") ? { label: "Secrets", state: "failed", detail: REASON_TEXT.secrets_unverifiable }
      : has("secret_in_change") ? { label: "Secrets", state: "failed", detail: `A commit adds a credential: ${(verdict.secretsFound ?? []).join("; ")}. Rewrite the branch without it and revoke it, or have an owner or admin allow it with a reason` }
      : { label: "Secrets", state: "ok", detail: "No commit adds a credential in a format V19 looks for" });
  }
  if (applying.some((rule) => Array.isArray(rule.dependencyPolicy))) {
    const blocked = verdict.dependenciesBlocked ?? [];
    const notChecked = verdict.dependenciesNotChecked ?? [];
    items.push(has("dependency_blocked")
      ? { label: "Dependencies", state: "failed", detail: `The dependency policy blocks: ${blocked.join("; ")}${has("dependencies_unverifiable") ? `. Also not checked: ${notChecked.join("; ") || "a lockfile V19 couldn't read"}` : ""}` }
      : has("dependencies_unverifiable")
        ? { label: "Dependencies", state: "failed", detail: notChecked.length ? `V19 couldn't check ${notChecked.join("; ")}, so this doesn't pass` : REASON_TEXT.dependencies_unverifiable }
        : { label: "Dependencies", state: "ok", detail: "No lockfile change the dependency policy blocks (V19 does not check for known vulnerabilities)" });
  }
  if (applying.some((rule) => rule.requireUpToDate)) {
    items.push(has("freshness_unverifiable") ? { label: "Up to date", state: "failed", detail: "V19 couldn't compare this branch with its target, so this doesn't pass" }
      : has("branch_behind") ? { label: "Up to date", state: "waiting", detail: `${verdict.behindBy ?? "Some"} commit${verdict.behindBy === 1 ? "" : "s"} behind the target branch. Update the branch, or add it to the merge queue, which tests it on the latest target` }
      : { label: "Up to date", state: "ok", detail: "Has every commit on the target branch, or the merge queue tests it on top of it" });
  }
  if (applying.some((rule) => rule.requireChangeTicket)) {
    items.push(has("change_ticket_missing") ? { label: "Change ticket", state: "failed", detail: REASON_TEXT.change_ticket_missing } : { label: "Change ticket", state: "ok", detail: "A change ticket is linked" });
  }
  if (applying.some((rule) => rule.requireTestsPassing)) {
    items.push(has("tests_failed") ? { label: "Tests", state: "failed", detail: REASON_TEXT.tests_failed }
      : has("tests_pending") ? { label: "Tests", state: "waiting", detail: REASON_TEXT.tests_pending }
      : has("tests_missing") ? { label: "Tests", state: "waiting", detail: REASON_TEXT.tests_missing }
      : { label: "Tests", state: "ok", detail: "Required checks passed on the latest commit" });
  }
  return markExceptions(markTrials(items, applying, verdict), verdict);
}


/** What merging into `targetBranch` will need, before a pull request exists. */
export interface MergePlan {
  environments: string[];
  review: boolean;
  /** Approvals needed from people who didn't write the change. */
  approvals: number;
  commitMessage: CommitMessageRule | null;
  authorDomains: string[];
  /** The pull request title rules that apply (every one must hold). */
  titleRules: TitleRule[];
  /** Branch name patterns, one list per environment; the branch must match a pattern of each. */
  branchPatterns: string[][];
  /** Where the head commit must have deployed first, as display labels. */
  deployFirst: string[];
  /** The file rules as one line ("2 protected paths · no .exe · files up to 5 MB"), or null when off. */
  fileRules: string | null;
  /** Commits that add a credential block the merge. */
  secrets: boolean;
  /** Lockfile changes are reviewed and the dependency policy can block the merge. */
  dependencies: boolean;
  codeOwners: boolean;
  conversations: boolean;
  /** The branch must hold the target's latest commit before merging (the merge queue counts). */
  upToDate: boolean;
  changeTicket: boolean;
  tests: boolean;
  checkNames: string[];
  /** Rules only on trial for this branch: worked out and shown on the pull request, never blocking. */
  trial: TrialRule[];
}

export function mergePlanFor(rules: readonly MergeCheckRule[], targetBranch: string): MergePlan {
  const matching = rules.filter((rule) => matchesPattern(targetBranch, rule.branchPattern));
  // The plan says what will block the merge, so rules on trial are left out of it and named apart.
  const applying = matching.map((rule) => enforcedRule(rule));
  return {
    environments: [...new Set(applying.map((rule) => rule.environmentName))].sort(),
    review: applying.length > 0,
    approvals: Math.max(1, ...applying.map((rule) => rule.requiredApprovals ?? 1)),
    commitMessage: applying.map((rule) => rule.commitMessage ?? null).find((rule): rule is CommitMessageRule => rule !== null) ?? null,
    authorDomains: [...new Set(applying.flatMap((rule) => rule.authorDomains ?? []))].sort(),
    titleRules: [...new Set(applying.map((rule) => rule.titleRule ?? null).filter((rule): rule is TitleRule => rule !== null))].sort(),
    branchPatterns: applying.map((rule) => [...(rule.branchPatterns ?? [])]).filter((list) => list.length > 0),
    deployFirst: [...new Set(applying.flatMap((rule) => (rule.requiredDeployments ?? []).map((target) => targetLabel(target, rule.deployTargetNames))))],
    fileRules: (() => {
      const combined = combineFileRules(applying.map((rule) => rule.fileRules ?? { paths: [], extensions: [], maxFileKb: null }));
      return hasFileRules(combined) ? fileRulesLine(combined) : null;
    })(),
    secrets: applying.some((rule) => Boolean(rule.blockSecrets)),
    dependencies: applying.some((rule) => Array.isArray(rule.dependencyPolicy)),
    codeOwners: applying.some((rule) => Boolean(rule.requireCodeOwners)),
    conversations: applying.some((rule) => Boolean(rule.requireResolvedConversations)),
    upToDate: applying.some((rule) => Boolean(rule.requireUpToDate)),
    changeTicket: applying.some((rule) => rule.requireChangeTicket),
    tests: applying.some((rule) => rule.requireTestsPassing),
    checkNames: [...new Set(applying.filter((rule) => rule.requireTestsPassing).flatMap((rule) => rule.requiredCheckNames))].sort(),
    trial: trialOnlyRules(matching),
  };
}
