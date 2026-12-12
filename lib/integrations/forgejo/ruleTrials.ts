/**
 * Try a V19 Code merge rule before enforcing it. Pure.
 *
 * GitHub rulesets have an "Evaluate" mode (Enterprise only): the rules run and
 * report what they would have blocked, but nothing is blocked. V19 offers the
 * same per environment and per rule: an owner or admin puts one of the
 * environment's V19 Code merge rules on trial (tag `merge:trial:<rule>`). The
 * merge check still reads the evidence and works out what the rule would say,
 * shows it on the pull request as "Trial", records it, and counts it for
 * the cockpit's trial insights, but the rule doesn't hold `v19/merge-check`, merges
 * from V19, the merge queue or "Merge when ready".
 *
 * Several environments combine as before: a rule on trial in one environment
 * still blocks when another environment covering the same branch enforces it.
 * Only V19's own rules can be on trial. Review, tests, change tickets and code
 * owners come from the shared deploy rules, which also gate deploys, so they
 * are always enforced.
 */

import type { MergeCheckReason, MergeCheckRule } from "./mergeCheck";
import { commitRulesFromTags } from "./commitRules";
import { conversationRuleOn } from "./conversationRule";
import { dependencyRuleFromTags } from "./dependencyRule";
import { deployTargetsFromTags } from "./deployRule";
import { fileRulesFromTags, hasFileRules } from "./fileRules";
import { hasNameRules, nameRulesFromTags } from "./nameRules";
import { secretRuleFromTags } from "./secretRule";
import { upToDateRuleOn } from "./upToDateRule";

export const TRIAL_TAG_PREFIX = "merge:trial:" as const;

export const TRIAL_RULES = ["approvals", "conversations", "commits", "names", "deployed", "files", "secrets", "dependencies", "up-to-date"] as const;
export type TrialRule = (typeof TRIAL_RULES)[number];

export const TRIAL_RULE_LABEL: Record<TrialRule, string> = {
  approvals: "Approvals needed",
  conversations: "Resolve conversations",
  commits: "Commit messages and authors",
  names: "Pull request title and branch name",
  deployed: "Deploy before merging",
  files: "File rules",
  secrets: "Block credentials",
  dependencies: "Dependency review",
  "up-to-date": "Up to date before merging",
};

/** Which trial rule each reason belongs to. Reasons from always-enforced rules have none. */
export const REASON_TRIAL_RULE: Partial<Record<MergeCheckReason, TrialRule>> = {
  approvals_short: "approvals",
  conversations_unresolved: "conversations",
  conversations_unverifiable: "conversations",
  commit_message_rule: "commits",
  commit_author_domain: "commits",
  commits_unverifiable: "commits",
  pull_title_rule: "names",
  branch_name_rule: "names",
  branch_name_unverifiable: "names",
  deployment_missing: "deployed",
  deployments_unverifiable: "deployed",
  file_path_protected: "files",
  file_type_blocked: "files",
  file_too_large: "files",
  files_unverifiable: "files",
  secret_in_change: "secrets",
  secrets_unverifiable: "secrets",
  dependency_blocked: "dependencies",
  dependencies_unverifiable: "dependencies",
  branch_behind: "up-to-date",
  freshness_unverifiable: "up-to-date",
};

function isTrialRule(value: string): value is TrialRule {
  return (TRIAL_RULES as readonly string[]).includes(value);
}

/** The environment's rules on trial, in the fixed order. Unknown names are ignored. */
export function trialRulesFromTags(tags: readonly string[] | null | undefined): TrialRule[] {
  if (!Array.isArray(tags)) return [];
  const named = new Set(tags.filter((tag) => tag.startsWith(TRIAL_TAG_PREFIX)).map((tag) => tag.slice(TRIAL_TAG_PREFIX.length)));
  return TRIAL_RULES.filter((rule) => named.has(rule));
}

/** The environment's tags with one rule put on trial or enforced again; other tags untouched. */
export function withTrialTag(tags: readonly string[], rule: TrialRule, trial: boolean): string[] {
  const tag = `${TRIAL_TAG_PREFIX}${rule}`;
  const rest = tags.filter((item) => item !== tag);
  return trial ? [...rest, tag] : rest;
}

/** The V19 Code merge rules the environment has set up, which are the ones that can go on trial. */
export function configuredTrialRules(tags: readonly string[] | null | undefined): TrialRule[] {
  const list = Array.isArray(tags) ? tags : [];
  const commit = commitRulesFromTags(list);
  const on: Record<TrialRule, boolean> = {
    approvals: commit.approvals > 1,
    conversations: conversationRuleOn(list),
    commits: commit.message !== null || commit.domains.length > 0,
    names: hasNameRules(nameRulesFromTags(list)),
    deployed: deployTargetsFromTags(list).length > 0,
    files: hasFileRules(fileRulesFromTags(list)),
    secrets: secretRuleFromTags(list),
    dependencies: dependencyRuleFromTags(list),
    "up-to-date": upToDateRuleOn(list),
  };
  return TRIAL_RULES.filter((rule) => on[rule]);
}

/**
 * The rule as it is enforced: every rule on trial switched off, and also `alsoOff`
 * (rules a person was granted an exception from for one pull request's head commit).
 */
export function enforcedRule(rule: MergeCheckRule, alsoOff: readonly TrialRule[] = []): MergeCheckRule {
  const trial = new Set([...(rule.trialRules ?? []), ...alsoOff]);
  if (trial.size === 0) return rule;
  return {
    ...rule,
    trialRules: [],
    ...(trial.has("approvals") ? { requiredApprovals: 1 } : {}),
    ...(trial.has("conversations") ? { requireResolvedConversations: false } : {}),
    ...(trial.has("commits") ? { commitMessage: null, authorDomains: [] } : {}),
    ...(trial.has("names") ? { titleRule: null, branchPatterns: [] } : {}),
    ...(trial.has("deployed") ? { requiredDeployments: [] } : {}),
    ...(trial.has("files") ? { fileRules: null } : {}),
    ...(trial.has("secrets") ? { blockSecrets: false } : {}),
    ...(trial.has("dependencies") ? { dependencyPolicy: null } : {}),
    ...(trial.has("up-to-date") ? { requireUpToDate: false } : {}),
  };
}

/** Rules some of these rules have on trial and none of them enforce: what is truly only on trial for this branch. */
export function trialOnlyRules(rules: readonly MergeCheckRule[]): TrialRule[] {
  const trial = new Set(rules.flatMap((rule) => rule.trialRules ?? []));
  return TRIAL_RULES.filter((name) => trial.has(name) && !rules.some((rule) => configuredOn(enforcedRule(rule), name)));
}

/** Whether this rule, as written, sets up `name` (whether or not it is on trial). */
export function configuredOn(rule: MergeCheckRule, name: TrialRule): boolean {
  switch (name) {
    case "approvals": return (rule.requiredApprovals ?? 1) > 1;
    case "conversations": return Boolean(rule.requireResolvedConversations);
    case "commits": return Boolean(rule.commitMessage) || (rule.authorDomains ?? []).length > 0;
    case "names": return Boolean(rule.titleRule) || (rule.branchPatterns ?? []).length > 0;
    case "deployed": return (rule.requiredDeployments ?? []).length > 0;
    case "files": return Boolean(rule.fileRules) && hasFileRules(rule.fileRules!);
    case "secrets": return Boolean(rule.blockSecrets);
    case "dependencies": return Array.isArray(rule.dependencyPolicy);
    case "up-to-date": return Boolean(rule.requireUpToDate);
  }
}

/** Reasons the full rules give that the enforced rules don't: what the rules on trial would have added. */
export function trialReasons(full: readonly MergeCheckReason[], enforced: readonly MergeCheckReason[]): MergeCheckReason[] {
  return full.filter((reason) => !enforced.includes(reason) && REASON_TRIAL_RULE[reason] !== undefined);
}

/** The rules those reasons belong to, in the fixed order. */
export function rulesOfReasons(reasons: readonly MergeCheckReason[]): TrialRule[] {
  const named = new Set(reasons.map((reason) => REASON_TRIAL_RULE[reason]).filter((rule): rule is TrialRule => rule !== undefined));
  return TRIAL_RULES.filter((rule) => named.has(rule));
}

/** One plain line for a comment or the audit trail. */
export function trialLine(rules: readonly TrialRule[]): string {
  if (rules.length === 0) return "";
  const names = rules.map((rule) => TRIAL_RULE_LABEL[rule]);
  return `Rules on trial that would have stopped it: ${names.join(", ")}.`;
}

/** Trial insights: one row per rule, from the merge checks and merges V19 recorded. */
export interface TrialInsight {
  rule: TrialRule;
  /** Distinct pull requests the rule would have held or failed when V19 checked them. */
  pullsHeld: number;
  /** Merges made through V19 the rule would have stopped. */
  mergesStopped: number;
}

/**
 * Counts per rule from recorded checks (`trialRules` on each check) and merges.
 * A pull request counts once per rule however often it was checked.
 */
export function trialInsights(
  checks: ReadonlyArray<{ repository: string; number: number; trialRules: readonly string[] }>,
  merges: ReadonlyArray<{ trialRules: readonly string[] }>,
  rules: readonly TrialRule[] = TRIAL_RULES,
): TrialInsight[] {
  return rules.map((rule) => ({
    rule,
    pullsHeld: new Set(checks.filter((check) => check.trialRules.includes(rule)).map((check) => `${check.repository}#${check.number}`)).size,
    mergesStopped: merges.filter((merge) => merge.trialRules.includes(rule)).length,
  }));
}

/** The plain-words line for one insight row. */
export function insightLine(insight: TrialInsight, days: number): string {
  if (insight.pullsHeld === 0 && insight.mergesStopped === 0) return `Would have stopped nothing V19 checked in the last ${days} days.`;
  const pulls = `${insight.pullsHeld} pull request${insight.pullsHeld === 1 ? "" : "s"}`;
  const merges = insight.mergesStopped === 0 ? "none of the merges through V19" : `${insight.mergesStopped} merge${insight.mergesStopped === 1 ? "" : "s"} through V19`;
  return `In the last ${days} days it would have held ${pulls} and stopped ${merges}.`;
}

export { isTrialRule };
