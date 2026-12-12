/**
 * How an exception to V19 Code merge rules is written down and read back. Pure, no imports,
 * so the desktop app's approvals queue can read it too. Rules in mergeExceptions.ts.
 */

export const EXCEPTION_RULES = ["conversations", "commits", "names", "deployed", "files", "dependencies", "up-to-date"] as const;
export type ExceptionRule = (typeof EXCEPTION_RULES)[number];

export const EXCEPTION_RULE_LABEL: Record<ExceptionRule, string> = {
  conversations: "Resolve conversations",
  commits: "Commit messages and authors",
  names: "Pull request title and branch name",
  deployed: "Deploy before merging",
  files: "File rules",
  dependencies: "Dependency review",
  "up-to-date": "Up to date before merging",
};

export function isExceptionRule(value: unknown): value is ExceptionRule {
  return typeof value === "string" && (EXCEPTION_RULES as readonly string[]).includes(value);
}

/** Requested rule names, de-duplicated and in the fixed order; null when any isn't one that can be excepted. */
export function parseExceptionRules(value: unknown): ExceptionRule[] | null {
  if (!Array.isArray(value) || value.length === 0 || value.length > EXCEPTION_RULES.length) return null;
  if (!value.every(isExceptionRule)) return null;
  const named = new Set(value);
  return EXCEPTION_RULES.filter((rule) => named.has(rule));
}

/** "File rules and Up to date before merging". */
export function exceptionRuleNames(rules: readonly string[]): string {
  const names = rules.filter(isExceptionRule).map((rule) => EXCEPTION_RULE_LABEL[rule]);
  return names.length <= 1 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

/** The reason every exception request is stored with, so queues and records can read it back. */
export interface ExceptionReason { owner: string; name: string; number: number; targetBranch: string; rules: ExceptionRule[]; why: string }

export function exceptionReasonText(input: ExceptionReason): string {
  return `Exception for ${input.owner}/${input.name}#${input.number} into ${input.targetBranch} [${input.rules.join(",")}]: ${input.why}`.slice(0, 2000);
}

const EXCEPTION_REASON = /^Exception for ([A-Za-z0-9_.-]{1,100})\/([A-Za-z0-9_.-]{1,100})#(\d{1,9}) into ([^[\n]{1,255}) \[([a-z,-]{1,200})\]: ([\s\S]*)$/;

export function parseExceptionReason(reason: string | null | undefined): ExceptionReason | null {
  const match = EXCEPTION_REASON.exec((reason ?? "").trim());
  if (!match) return null;
  const number = Number(match[3]);
  if (!Number.isSafeInteger(number) || number < 1) return null;
  const rules = parseExceptionRules(match[5]!.split(","));
  if (!rules) return null;
  return { owner: match[1]!, name: match[2]!, number, targetBranch: match[4]!.trim(), rules, why: match[6]!.trim() };
}

/** Why an exception request is refused, in plain words. */
export const EXCEPTION_ERROR_TEXT: Record<string, string> = {
  invalid_rules: "Choose at least one rule that can be excepted.",
  reason_required: `Write why, in 20 to 500 characters. Approvers read it and it stays in the change record.`,
  rule_not_enforced: "No environment this branch feeds enforces that rule, so there's nothing to except.",
  exceptions_not_allowed: "An environment this branch feeds doesn't allow exceptions. An owner or admin can allow them in Integrations → V19 Code.",
  head_changed: "The pull request has a newer commit. Reload and ask again for the new commit.",
  pull_request_closed: "The pull request is closed.",
  pull_request_not_found: "V19 couldn't find this pull request.",
  repository_not_registered: "This repository isn't registered with V19.",
  forgejo_not_connected: "V19 Code isn't connected.",
  forgejo_auth_failed: "V19 Code refused V19's token. Reconnect it in Integrations → V19 Code.",
  forgejo_api_failed: "V19 Code didn't answer. Try again in a moment.",
};
