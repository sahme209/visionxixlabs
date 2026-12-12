/**
 * Pull request title and branch name rules for V19 Code. Pure.
 *
 * GitHub rulesets can restrict a pull request's branch name and commit metadata;
 * Gitea and Forgejo can't require anything of a pull request's title or the
 * name of the branch it comes from. V19 adds two rules per environment, each a
 * tag on the environment a branch deploys to, enforced in `v19/merge-check` and
 * again on every merge from V19:
 *
 * - `merge:pull-title:ticket|conventional`: the title names a ticket (CHG/INC/REQ
 *   number or a key like ABC-123), or follows the Conventional Commits form, the
 *   same test as the commit message rule. Squash merges from V19 use the title as
 *   the commit message, so this is the rule that keeps main's history readable.
 * - `merge:branch-name:<pattern>` (up to 5): the pull request's branch name
 *   matches one of these patterns. `*` matches within one part of the name, `**`
 *   across slashes, `?` one character.
 *
 * Several environments combine: a title must follow every title rule that
 * applies, and a branch name must match a pattern of every environment that
 * names some. When V19 doesn't know the branch name, the branch rule doesn't pass.
 */

import { messageFollows, type CommitMessageRule } from "./commitRules";

export const TITLE_TAG_PREFIX = "merge:pull-title:" as const;
export const BRANCH_TAG_PREFIX = "merge:branch-name:" as const;

export const MAX_BRANCH_PATTERNS = 5;
export const MAX_PATTERN_LENGTH = 80;

export type TitleRule = CommitMessageRule;
export const TITLE_RULES: readonly TitleRule[] = ["ticket", "conventional"];

export interface NameRuleSettings {
  title: TitleRule | null;
  /** Branch name patterns, sorted; empty = any branch name. */
  branches: string[];
}

export const DEFAULT_NAME_RULES: NameRuleSettings = { title: null, branches: [] };

const PATTERN = /^[A-Za-z0-9._/*?-]+$/;

/** A cleaned branch name pattern, or null when it isn't one V19 accepts. */
export function normalizeBranchPattern(input: string): string | null {
  const pattern = input.trim();
  if (pattern.length === 0 || pattern.length > MAX_PATTERN_LENGTH) return null;
  if (!PATTERN.test(pattern)) return null;
  if (pattern.includes("..") || pattern.startsWith("/") || pattern.endsWith("/") || pattern.includes("//")) return null;
  // A pattern without any fixed character matches every branch name: it would be a rule that never says no.
  if (!/[A-Za-z0-9._-]/.test(pattern)) return null;
  return pattern;
}

/** The rules an environment's tags switch on. Malformed tags are ignored. */
export function nameRulesFromTags(tags: readonly string[] | null | undefined): NameRuleSettings {
  let title: TitleRule | null = null;
  const branches: string[] = [];
  for (const tag of Array.isArray(tags) ? tags : []) {
    if (tag.startsWith(TITLE_TAG_PREFIX)) {
      const value = tag.slice(TITLE_TAG_PREFIX.length);
      if ((TITLE_RULES as readonly string[]).includes(value)) title = value as TitleRule;
    } else if (tag.startsWith(BRANCH_TAG_PREFIX)) {
      const pattern = normalizeBranchPattern(tag.slice(BRANCH_TAG_PREFIX.length));
      if (pattern && !branches.includes(pattern) && branches.length < MAX_BRANCH_PATTERNS) branches.push(pattern);
    }
  }
  return { title, branches: branches.sort() };
}

export function hasNameRules(settings: NameRuleSettings): boolean {
  return settings.title !== null || settings.branches.length > 0;
}

export type NameRuleInputError = "title_rule_invalid" | "branch_pattern_invalid" | "too_many_branch_patterns";

/** Checks what a person asked for; the cleaned settings or why it was refused. */
export function parseNameRuleInput(input: { title: unknown; branches: unknown }):
  { ok: true; settings: NameRuleSettings } | { ok: false; error: NameRuleInputError } {
  const title = input.title ?? null;
  if (title !== null && !(TITLE_RULES as readonly unknown[]).includes(title)) return { ok: false, error: "title_rule_invalid" };
  if (!Array.isArray(input.branches)) return { ok: false, error: "branch_pattern_invalid" };
  const branches: string[] = [];
  for (const raw of input.branches) {
    const pattern = typeof raw === "string" ? normalizeBranchPattern(raw) : null;
    if (!pattern) return { ok: false, error: "branch_pattern_invalid" };
    if (!branches.includes(pattern)) branches.push(pattern);
  }
  if (branches.length > MAX_BRANCH_PATTERNS) return { ok: false, error: "too_many_branch_patterns" };
  return { ok: true, settings: { title: title as TitleRule | null, branches: branches.sort() } };
}

/** The environment's tags with these rules; other tags untouched. */
export function withNameRuleTags(tags: readonly string[], settings: NameRuleSettings): string[] {
  const rest = tags.filter((tag) => !tag.startsWith(TITLE_TAG_PREFIX) && !tag.startsWith(BRANCH_TAG_PREFIX));
  return [
    ...rest,
    ...(settings.title ? [`${TITLE_TAG_PREFIX}${settings.title}`] : []),
    ...settings.branches.map((pattern) => `${BRANCH_TAG_PREFIX}${pattern}`),
  ];
}

export function sameNameRules(a: NameRuleSettings, b: NameRuleSettings): boolean {
  return a.title === b.title && a.branches.join(",") === b.branches.join(",");
}

function patternRegExp(pattern: string): RegExp {
  let source = "";
  for (let i = 0; i < pattern.length; i += 1) {
    const char = pattern[i]!;
    if (char === "*" && pattern[i + 1] === "*") { source += ".*"; i += 1; }
    else if (char === "*") source += "[^/]*";
    else if (char === "?") source += "[^/]";
    else source += char.replace(/[.\-]/g, (c) => `\\${c}`);
  }
  return new RegExp(`^${source}$`);
}

/** Whether a branch name matches a pattern: `*` within one part, `**` across slashes, `?` one character. */
export function branchMatches(pattern: string, branch: string): boolean {
  if (branch.length === 0 || branch.length > 255) return false;
  return patternRegExp(pattern).test(branch);
}

export function titleFollows(rule: TitleRule, title: string): boolean {
  return messageFollows(rule, title);
}

export interface NameRuleFindings {
  /** The title rules (at most both) the title doesn't follow. */
  titleBreaks: TitleRule[];
  /** Pattern lists (one per environment) the branch name matches none of. */
  branchMisses: string[][];
  /** A branch rule applies but V19 doesn't know the branch name. */
  branchUnknown: boolean;
}

/**
 * What the rules of every applying environment say about this pull request.
 * `rules` holds each environment's settings; a list with no patterns asks nothing of the branch.
 */
export function nameRuleFindings(rules: readonly NameRuleSettings[], pull: { title: string; headBranch: string | null | undefined }): NameRuleFindings {
  const titleRules = [...new Set(rules.map((rule) => rule.title).filter((rule): rule is TitleRule => rule !== null))].sort();
  const titleBreaks = titleRules.filter((rule) => !titleFollows(rule, pull.title));
  const lists = rules.map((rule) => rule.branches).filter((list) => list.length > 0);
  const branch = typeof pull.headBranch === "string" ? pull.headBranch : "";
  const branchUnknown = lists.length > 0 && branch.length === 0;
  const branchMisses = branchUnknown ? [] : lists.filter((list) => !list.some((pattern) => branchMatches(pattern, branch)));
  return { titleBreaks, branchMisses, branchUnknown };
}

export const TITLE_RULE_TEXT: Record<TitleRule, string> = {
  ticket: "names a ticket (CHG, INC or REQ number, or a key like ABC-123)",
  conventional: "starts like \"fix: …\" or \"feat(scope): …\" (Conventional Commits)",
};

/** The same rules, after "the title must …". */
export const TITLE_RULE_MUST: Record<TitleRule, string> = {
  ticket: "name a ticket (CHG, INC or REQ number, or a key like ABC-123)",
  conventional: "start like \"fix: …\" or \"feat(scope): …\" (Conventional Commits)",
};

/** One sentence describing an environment's rules, for the settings panel. */
export function nameRulesLine(settings: NameRuleSettings): string {
  const parts: string[] = [];
  if (settings.title) parts.push(settings.title === "ticket" ? "ticket in the title" : "Conventional Commits title");
  if (settings.branches.length > 0) parts.push(`branches ${settings.branches.join(", ")}`);
  return parts.length === 0 ? "Off" : parts.join(" · ");
}
