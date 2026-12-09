/**
 * Release tags only through V19 (V19 Code). Pure.
 *
 * GitHub's tag rulesets say who may create, move or delete tags matching a
 * pattern. V19 goes further for release tags, the ones deploys are made from:
 * owners and admins name up to 5 patterns per environment (tag
 * `merge:release-tags:<pattern>`), and for every V19 Code repository that
 * deploys there
 *
 * - V19 asks the server to protect each pattern so that only V19's own
 *   account may create or delete those tags (Gitea/Forgejo tag protection,
 *   enforced by the server for git pushes and API calls alike, site admins
 *   included), and
 * - V19 itself only makes such a tag on a commit that is already on the
 *   repository's default branch, so a release tag always names merged code,
 *   and records who made it.
 *
 * Patterns are globs: `*` any run of characters (including `/`), `?` one
 * character, matched against the whole tag name, case-sensitive, the same way
 * the server matches them.
 */

export const RELEASE_TAG_PREFIX = "merge:release-tags:" as const;
export const MAX_RELEASE_TAG_PATTERNS = 5;

const PATTERN = /^[A-Za-z0-9._\-/*?]{1,60}$/;

/** A cleaned pattern, or null when V19 doesn't accept it. */
export function normalizeReleaseTagPattern(input: string): string | null {
  const pattern = input.trim();
  if (!PATTERN.test(pattern)) return null;
  // A leading slash would turn it into a regular expression on the server.
  if (pattern.startsWith("/") || pattern.startsWith("-") || pattern.startsWith(".")) return null;
  if (pattern.includes("..") || pattern.includes("//")) return null;
  return pattern;
}

/** The release tag patterns an environment's tags name, cleaned and capped. */
export function releaseTagPatternsFromTags(tags: readonly string[]): string[] {
  const patterns: string[] = [];
  for (const tag of tags) {
    if (!tag.startsWith(RELEASE_TAG_PREFIX)) continue;
    const pattern = normalizeReleaseTagPattern(tag.slice(RELEASE_TAG_PREFIX.length));
    if (pattern && !patterns.includes(pattern) && patterns.length < MAX_RELEASE_TAG_PATTERNS) patterns.push(pattern);
  }
  return patterns;
}

/** The environment's tags with its release tag patterns replaced; other tags kept in order. */
export function withReleaseTagPatterns(tags: readonly string[], patterns: readonly string[]): string[] {
  const kept = tags.filter((tag) => !tag.startsWith(RELEASE_TAG_PREFIX));
  const clean: string[] = [];
  for (const input of patterns) {
    const pattern = normalizeReleaseTagPattern(input);
    if (pattern && !clean.includes(pattern) && clean.length < MAX_RELEASE_TAG_PATTERNS) clean.push(pattern);
  }
  return [...kept, ...clean.map((pattern) => `${RELEASE_TAG_PREFIX}${pattern}`)];
}

/** Patterns from several environments, each once, in the order first seen. */
export function combineReleaseTagPatterns(lists: ReadonlyArray<readonly string[]>): string[] {
  const out: string[] = [];
  for (const list of lists) for (const pattern of list) if (!out.includes(pattern)) out.push(pattern);
  return out;
}

function globRegExp(pattern: string): RegExp {
  let source = "";
  for (const char of pattern) {
    if (char === "*") source += "[\\s\\S]*";
    else if (char === "?") source += "[\\s\\S]";
    else source += char.replace(/[.+^${}()|[\]\\/-]/g, "\\$&");
  }
  return new RegExp(`^${source}$`);
}

/** Whether a tag name matches a pattern, as the server matches it. */
export function tagMatches(pattern: string, tag: string): boolean {
  const clean = normalizeReleaseTagPattern(pattern);
  return clean !== null && globRegExp(clean).test(tag);
}

/** The first pattern a tag name matches, or null. */
export function matchingReleaseTagPattern(patterns: readonly string[], tag: string): string | null {
  return patterns.find((pattern) => tagMatches(pattern, tag)) ?? null;
}

/** One tag protection rule as the server reports it. */
export interface TagProtection {
  id: number;
  pattern: string;
  users: string[];
  teams: string[];
}

export type ProtectionState =
  /** Only V19's account may create or delete these tags. */
  | { kind: "only_v19" }
  /** The server protects them, but other people or teams may create them too. */
  | { kind: "others_too"; users: string[]; teams: string[] }
  /** The server protects them without V19's account: V19 can't make them either. */
  | { kind: "v19_left_out" }
  /** The server doesn't protect them (yet). */
  | { kind: "missing" };

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/** How the server protects one pattern, given its rules and V19's login. */
export function protectionState(pattern: string, protections: readonly TagProtection[], v19Login: string): ProtectionState {
  const rule = protections.find((entry) => entry.pattern === pattern);
  if (!rule) return { kind: "missing" };
  if (!rule.users.some((user) => same(user, v19Login))) return { kind: "v19_left_out" };
  const users = rule.users.filter((user) => !same(user, v19Login));
  if (users.length > 0 || rule.teams.length > 0) return { kind: "others_too", users, teams: [...rule.teams] };
  return { kind: "only_v19" };
}

/** Whether V19 made (and may therefore remove) this server rule: V19's account alone. */
export function isV19OnlyProtection(rule: TagProtection, v19Login: string): boolean {
  return rule.teams.length === 0 && rule.users.length === 1 && same(rule.users[0]!, v19Login);
}

export interface ProtectionPlan {
  /** Patterns to protect for V19 alone. */
  create: string[];
  /** V19-only rules for patterns no environment asks for any more (only when removal is allowed). */
  remove: TagProtection[];
}

/**
 * What to change on the server so every wanted pattern is protected. V19 never
 * changes a rule someone else made (it reports it instead), and only removes
 * V19-only rules for patterns that were asked for before and aren't now.
 */
export function planTagProtection(input: {
  wanted: readonly string[];
  protections: readonly TagProtection[];
  v19Login: string;
  /** Patterns this change stopped asking for; V19-only rules for them may go. */
  dropped?: readonly string[];
}): ProtectionPlan {
  const create = input.wanted.filter((pattern) => !input.protections.some((rule) => rule.pattern === pattern));
  const dropped = (input.dropped ?? []).filter((pattern) => !input.wanted.includes(pattern));
  const remove = input.protections.filter((rule) => dropped.includes(rule.pattern) && isV19OnlyProtection(rule, input.v19Login));
  return { create, remove };
}

export type ReleaseTagDecision =
  | { ok: true; pattern: string | null }
  | { ok: false; error: "release_tag_unmerged"; pattern: string; defaultBranch: string }
  | { ok: false; error: "release_tags_unverifiable" };

/**
 * Whether V19 may make this tag. Tags no pattern matches are always fine.
 * A matching tag needs its commit on the default branch; not knowing is a no.
 */
export function decideReleaseTag(input: {
  tag: string;
  patterns: readonly string[] | null;
  defaultBranch: string | null;
  /** Commits on the target that aren't on the default branch; null when unknown. */
  aheadOfDefault: number | null;
}): ReleaseTagDecision {
  if (input.patterns === null) return { ok: false, error: "release_tags_unverifiable" };
  const pattern = matchingReleaseTagPattern(input.patterns, input.tag);
  if (!pattern) return { ok: true, pattern: null };
  if (!input.defaultBranch || input.aheadOfDefault === null) return { ok: false, error: "release_tags_unverifiable" };
  if (input.aheadOfDefault > 0) return { ok: false, error: "release_tag_unmerged", pattern, defaultBranch: input.defaultBranch };
  return { ok: true, pattern };
}

/** One line for a pattern's server state, for people. */
export function protectionLine(pattern: string, state: ProtectionState | null): string {
  if (!state) return `V19 couldn't read how the server protects ${pattern} tags.`;
  switch (state.kind) {
    case "only_v19": return `Only V19 can create or delete ${pattern} tags.`;
    case "others_too": return `The server also lets ${[...state.users, ...state.teams.map((team) => `team ${team}`)].join(", ")} create ${pattern} tags directly; remove them on the server to keep these tags to V19.`;
    case "v19_left_out": return `The server protects ${pattern} tags without V19's account, so V19 can't make them either; add V19's account to that rule on the server.`;
    case "missing": return `The server doesn't protect ${pattern} tags yet; V19 adds the rule on its next check.`;
  }
}
