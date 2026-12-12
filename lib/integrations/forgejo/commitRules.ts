/**
 * Review and commit rules for V19 Code pull requests. Pure.
 *
 * Gitea and Forgejo can require a number of approvals in branch protection,
 * but they have no rule on what the commits themselves say or who wrote them.
 * V19 adds three rules per environment, each a tag on the environment a branch
 * deploys to, enforced in `v19/merge-check` and again on every merge from V19:
 *
 * - `merge:approvals:<2..6>`: that many approvals on the latest commit from
 *   people who didn't write or commit any of it (an approval given in V19
 *   needs the same number of approvers).
 * - `merge:commit-message:ticket|conventional`: every commit message names a
 *   ticket (CHG/INC/REQ number or a key like ABC-123), or follows the
 *   Conventional Commits form ("fix: …", "feat(api): …").
 * - `merge:author-domain:<domain>` (up to 5): every commit's author and
 *   committer email is at one of these domains, exactly.
 *
 * Merge commits (two or more parents) are left out of the commit rules: the
 * server makes them when a branch is updated from its base, and their message
 * and committer come from whoever pressed Update. When V19 can't read every
 * commit, the commit rules don't pass.
 */

export const APPROVALS_TAG_PREFIX = "merge:approvals:" as const;
export const MESSAGE_TAG_PREFIX = "merge:commit-message:" as const;
export const DOMAIN_TAG_PREFIX = "merge:author-domain:" as const;

export const MIN_APPROVALS = 1;
export const MAX_APPROVALS = 6;
export const MAX_DOMAINS = 5;
/** At most this many offending commits are named in the check's evidence. */
export const MAX_NAMED_COMMITS = 20;

export type CommitMessageRule = "ticket" | "conventional";
export const COMMIT_MESSAGE_RULES: readonly CommitMessageRule[] = ["ticket", "conventional"];

export interface CommitRuleSettings {
  /** Approvals needed from people who didn't write the change; 1 = the normal rule. */
  approvals: number;
  message: CommitMessageRule | null;
  /** Lower-case domains; empty = any author. */
  domains: string[];
}

export const DEFAULT_COMMIT_RULES: CommitRuleSettings = { approvals: 1, message: null, domains: [] };

const DOMAIN = /^(?=.{3,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

export function normalizeDomain(input: string): string | null {
  const domain = input.trim().toLowerCase().replace(/^@/, "");
  return DOMAIN.test(domain) ? domain : null;
}

/** The rules an environment's tags switch on. Malformed tags are ignored. */
export function commitRulesFromTags(tags: readonly string[]): CommitRuleSettings {
  let approvals = 1;
  let message: CommitMessageRule | null = null;
  const domains: string[] = [];
  for (const tag of tags) {
    if (tag.startsWith(APPROVALS_TAG_PREFIX)) {
      const value = tag.slice(APPROVALS_TAG_PREFIX.length);
      if (/^[1-9]$/.test(value)) approvals = Math.max(approvals, Math.min(MAX_APPROVALS, Number(value)));
    } else if (tag.startsWith(MESSAGE_TAG_PREFIX)) {
      const value = tag.slice(MESSAGE_TAG_PREFIX.length);
      if ((COMMIT_MESSAGE_RULES as readonly string[]).includes(value)) message = value as CommitMessageRule;
    } else if (tag.startsWith(DOMAIN_TAG_PREFIX)) {
      const domain = normalizeDomain(tag.slice(DOMAIN_TAG_PREFIX.length));
      if (domain && !domains.includes(domain) && domains.length < MAX_DOMAINS) domains.push(domain);
    }
  }
  return { approvals, message, domains: domains.sort() };
}

export type CommitRuleInputError = "approvals_invalid" | "message_rule_invalid" | "domain_invalid" | "too_many_domains";

/** Checks what a person asked for; the cleaned settings or why it was refused. */
export function parseCommitRuleInput(input: { approvals: unknown; message: unknown; domains: unknown }):
  { ok: true; settings: CommitRuleSettings } | { ok: false; error: CommitRuleInputError } {
  const approvals = input.approvals;
  if (typeof approvals !== "number" || !Number.isInteger(approvals) || approvals < MIN_APPROVALS || approvals > MAX_APPROVALS) return { ok: false, error: "approvals_invalid" };
  const message = input.message ?? null;
  if (message !== null && !(COMMIT_MESSAGE_RULES as readonly unknown[]).includes(message)) return { ok: false, error: "message_rule_invalid" };
  if (!Array.isArray(input.domains)) return { ok: false, error: "domain_invalid" };
  const domains: string[] = [];
  for (const raw of input.domains) {
    const domain = typeof raw === "string" ? normalizeDomain(raw) : null;
    if (!domain) return { ok: false, error: "domain_invalid" };
    if (!domains.includes(domain)) domains.push(domain);
  }
  if (domains.length > MAX_DOMAINS) return { ok: false, error: "too_many_domains" };
  return { ok: true, settings: { approvals, message: message as CommitMessageRule | null, domains: domains.sort() } };
}

/** The environment's tags with these rules; other tags untouched. */
export function withCommitRuleTags(tags: readonly string[], settings: CommitRuleSettings): string[] {
  const rest = tags.filter((tag) => !tag.startsWith(APPROVALS_TAG_PREFIX) && !tag.startsWith(MESSAGE_TAG_PREFIX) && !tag.startsWith(DOMAIN_TAG_PREFIX));
  return [
    ...rest,
    ...(settings.approvals > 1 ? [`${APPROVALS_TAG_PREFIX}${settings.approvals}`] : []),
    ...(settings.message ? [`${MESSAGE_TAG_PREFIX}${settings.message}`] : []),
    ...settings.domains.map((domain) => `${DOMAIN_TAG_PREFIX}${domain}`),
  ];
}

export function sameCommitRules(a: CommitRuleSettings, b: CommitRuleSettings): boolean {
  return a.approvals === b.approvals && a.message === b.message && a.domains.join(",") === b.domains.join(",");
}

/** One commit of a pull request, as V19 read it. */
export interface CommitFacts {
  sha: string;
  message: string;
  authorEmail: string;
  committerEmail: string;
  /** Two or more parents: a merge commit, left out of the commit rules. */
  merge: boolean;
}

export interface CommitEvidence {
  /** False when V19 couldn't read every commit; then the commit rules don't pass. */
  complete: boolean;
  commits: readonly CommitFacts[];
}

const CHANGE_NUMBER = /\b(?:CHG|INC|REQ)\d{4,}\b/;
const TICKET_KEY = /\b([A-Z][A-Z0-9]{1,9})-\d{1,9}\b/g;
/** Prefixes that look like ticket keys but name standards ("UTF-8", "SHA-256"). */
const NOT_TICKETS = new Set(["UTF", "SHA", "ISO", "AES", "RSA", "TLS", "SSL", "HTTP", "IPV4", "IPV6", "MD", "CVE", "RFC", "ES", "TS"]);
const CONVENTIONAL = /^(?:feat|fix|docs|style|refactor|perf|test|build|ci|chore|revert)(?:\([^()\r\n]{1,40}\))?!?: \S/;

export function messageFollows(rule: CommitMessageRule, message: string): boolean {
  if (rule === "ticket") {
    const text = message.slice(0, 4000);
    if (CHANGE_NUMBER.test(text)) return true;
    for (const match of text.matchAll(TICKET_KEY)) if (!NOT_TICKETS.has(match[1]!)) return true;
    return false;
  }
  const first = message.split(/\r?\n/, 1)[0] ?? "";
  return CONVENTIONAL.test(first.slice(0, 400));
}

function domainOf(email: string): string {
  const at = email.trim().toLowerCase().lastIndexOf("@");
  return at < 0 ? "" : email.trim().toLowerCase().slice(at + 1);
}

export interface CommitRuleFindings {
  /** Short shas of commits whose message breaks the rule. */
  badMessages: string[];
  /** "short-sha email" of commits by someone outside the allowed domains. */
  badAuthors: string[];
}

/** Which commits break the message and author rules. Merge commits are left out. */
export function commitRuleFindings(commits: readonly CommitFacts[], rule: { message: CommitMessageRule | null; domains: readonly string[] }): CommitRuleFindings {
  const badMessages: string[] = [];
  const badAuthors: string[] = [];
  for (const commit of commits) {
    if (commit.merge) continue;
    const short = commit.sha.slice(0, 7);
    if (rule.message && !messageFollows(rule.message, commit.message)) badMessages.push(short);
    if (rule.domains.length > 0) {
      const outside = [commit.authorEmail, commit.committerEmail].find((email) => !rule.domains.includes(domainOf(email)));
      if (outside !== undefined) badAuthors.push(`${short} ${outside.trim().toLowerCase() || "(no email)"}`);
    }
  }
  return { badMessages: badMessages.slice(0, MAX_NAMED_COMMITS), badAuthors: badAuthors.slice(0, MAX_NAMED_COMMITS) };
}

export const MESSAGE_RULE_TEXT: Record<CommitMessageRule, string> = {
  ticket: "names a ticket (CHG, INC or REQ number, or a key like ABC-123)",
  conventional: "starts like \"fix: …\" or \"feat(scope): …\" (Conventional Commits)",
};

/** One sentence describing an environment's rules, for the settings panel. */
export function commitRulesLine(settings: CommitRuleSettings): string {
  const parts: string[] = [];
  if (settings.approvals > 1) parts.push(`${settings.approvals} approvals`);
  if (settings.message) parts.push(settings.message === "ticket" ? "ticket in every commit" : "Conventional Commits");
  if (settings.domains.length > 0) parts.push(`authors at ${settings.domains.join(", ")}`);
  return parts.length === 0 ? "Off" : parts.join(" · ");
}
