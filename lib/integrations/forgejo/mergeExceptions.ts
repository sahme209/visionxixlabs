/**
 * Exceptions to V19 Code merge rules, for one pull request's exact head commit. Pure.
 *
 * GitHub rulesets have a bypass list: named roles, teams or apps may merge past
 * a rule, and the record of who did is thin. V19 does it the governed way:
 * an owner or admin first allows exceptions for an environment (tag
 * `merge:exceptions`), then anyone who may merge asks for an exception from
 * named rules on one pull request, with a written reason. Someone else who may
 * approve deploys to that environment (its approver group, or owners and
 * admins), and who wrote no part of the change, approves it in the same queue as
 * every other approval. The exception covers that head commit only, for 24 hours;
 * a new push needs a new one. Every step is audited and lands in the change record.
 *
 * Only rules about the change's shape can be excepted. Review and approval
 * counts, tests, change tickets, code owners and credentials never can: the first
 * five are the two-person rule itself, and a credential has its own per-finding
 * allowance. Another environment covering the same branch that enforces the rule
 * without allowing exceptions still blocks.
 */

import type { MergeCheckReason, MergeCheckRule } from "./mergeCheck";
import { configuredOn, enforcedRule, REASON_TRIAL_RULE, TRIAL_RULES, type TrialRule } from "./ruleTrials";
import {
  EXCEPTION_ERROR_TEXT, EXCEPTION_RULES, EXCEPTION_RULE_LABEL, exceptionReasonText, exceptionRuleNames, isExceptionRule, parseExceptionReason, parseExceptionRules,
  type ExceptionReason, type ExceptionRule,
} from "./exceptionReason";

export const EXCEPTIONS_TAG = "merge:exceptions" as const;
export const MERGE_EXCEPTION_KIND = "exception" as const;
export const EXCEPTION_VALID_HOURS = 24;
export const EXCEPTION_REASON_MIN = 20;
export const EXCEPTION_REASON_MAX = 500;

export { EXCEPTION_ERROR_TEXT, EXCEPTION_RULES, EXCEPTION_RULE_LABEL, exceptionReasonText, exceptionRuleNames, isExceptionRule, parseExceptionReason, parseExceptionRules };
export type { ExceptionReason, ExceptionRule };

export function exceptionsAllowed(tags: readonly string[] | null | undefined): boolean {
  return Array.isArray(tags) && tags.includes(EXCEPTIONS_TAG);
}

/** The environment's tags with exceptions allowed or not; other tags untouched. */
export function withExceptionsTag(tags: readonly string[], on: boolean): string[] {
  const rest = tags.filter((tag) => tag !== EXCEPTIONS_TAG);
  return on ? [...rest, EXCEPTIONS_TAG] : rest;
}

export type ExceptionPlan =
  | { ok: true; environments: string[] }
  | { ok: false; error: "rule_not_enforced"; rules: ExceptionRule[] }
  | { ok: false; error: "exceptions_not_allowed"; environments: string[] };

/**
 * Which environments must approve an exception from these rules on a pull request into this branch.
 * `applying` are the rules covering the target branch. Every environment that enforces one of the
 * rules must allow exceptions, or the exception couldn't change anything and isn't asked for.
 */
export function exceptionPlan(applying: readonly MergeCheckRule[], rules: readonly ExceptionRule[]): ExceptionPlan {
  const enforcing = (name: ExceptionRule) => applying.filter((rule) => configuredOn(enforcedRule(rule), name));
  const unenforced = rules.filter((name) => enforcing(name).length === 0);
  if (unenforced.length > 0) return { ok: false, error: "rule_not_enforced", rules: unenforced };
  const involved = [...new Map(rules.flatMap(enforcing).map((rule) => [rule.environmentName, rule])).values()];
  const closed = [...new Set(involved.filter((rule) => !rule.allowExceptions).map((rule) => rule.environmentName))].sort();
  if (closed.length > 0) return { ok: false, error: "exceptions_not_allowed", environments: closed };
  return { ok: true, environments: [...new Set(involved.map((rule) => rule.environmentName))].sort() };
}

/**
 * The rules excepted for one environment's rule: the approved exceptions for that environment,
 * and only while it still allows exceptions (switching it off ends every exception at once).
 */
export function exceptedFor(rule: MergeCheckRule, exceptions: Readonly<Record<string, readonly TrialRule[]>> | undefined): TrialRule[] {
  if (!rule.allowExceptions || !exceptions) return [];
  const granted = new Set((exceptions[rule.environmentName] ?? []).filter(isExceptionRule));
  return TRIAL_RULES.filter((name) => granted.has(name as ExceptionRule));
}

/** One plain line for a merge comment or the audit trail. */
export function exceptionLine(rules: readonly TrialRule[]): string {
  if (rules.length === 0) return "";
  return `Merged with an approved exception from: ${exceptionRuleNames(rules)}.`;
}

/** Reasons that an exception removed: what the excepted rules would have held back. */
export function exceptedReasons(before: readonly MergeCheckReason[], after: readonly MergeCheckReason[]): MergeCheckReason[] {
  return before.filter((reason) => !after.includes(reason) && REASON_TRIAL_RULE[reason] !== undefined);
}

/**
 * The rules someone could ask an exception from on this pull request now: rules whose findings
 * hold the merge check, that can be excepted, and whose every enforcing environment allows exceptions.
 */
export function askableExceptionRules(applying: readonly MergeCheckRule[], reasons: readonly MergeCheckReason[]): ExceptionRule[] {
  const held = new Set(reasons.map((reason) => REASON_TRIAL_RULE[reason]).filter(isExceptionRule));
  return EXCEPTION_RULES.filter((rule) => held.has(rule) && exceptionPlan(applying, [rule]).ok);
}
