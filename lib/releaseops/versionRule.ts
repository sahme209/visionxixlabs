/**
 * Version rules (Octopus "channel package version rules"): an environment tagged
 * `version-rule:<range>` only accepts deployments of a Git tag whose version satisfies the range,
 * for example `version-rule:>=2.0.0 <3.0.0`, `version-rule:^2.4` or `version-rule:stable`.
 *
 * Range syntax (a small, predictable subset of npm semver ranges):
 * - comparators `>=`, `>`, `<=`, `<`, `=` followed by a version (`2`, `2.4`, `2.4.1`, `2.4.1-rc.1`);
 * - `^2.4.1` (same major), `~2.4.1` (same minor), `2.x` / `2.4.x` / `*` wildcards, a bare version;
 * - `stable` refuses pre-release versions such as `2.5.0-rc.1`;
 * - space means AND; `||` means OR.
 * A leading `v` on the tag (`v2.4.1`) is ignored. A tag that is not a version never satisfies a rule,
 * and a branch deploy is refused outright, because a branch has no version.
 *
 * Pure: no I/O.
 */

export const VERSION_RULE_PREFIX = "version-rule:";

export interface Version { major: number; minor: number; patch: number; pre: string[] }

const VERSION = /^v?(\d{1,9})(?:\.(\d{1,9}))?(?:\.(\d{1,9}))?(?:-([0-9A-Za-z.-]{1,64}))?(?:\+[0-9A-Za-z.-]{1,64})?$/;

/** Parse a full version (major.minor.patch, optional pre-release); null when it isn't one. */
export function parseVersion(s: string): Version | null {
  const m = VERSION.exec(s.trim());
  if (!m || m[2] === undefined || m[3] === undefined) return null;
  return { major: Number(m[1]), minor: Number(m[2]), patch: Number(m[3]), pre: m[4] ? m[4].split(".") : [] };
}

function comparePre(a: string[], b: string[]): number {
  if (!a.length || !b.length) return a.length ? -1 : b.length ? 1 : 0; // a release sorts after its pre-releases
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    if (a[i] === undefined) return -1;
    if (b[i] === undefined) return 1;
    const na = /^\d+$/.test(a[i]), nb = /^\d+$/.test(b[i]);
    if (na && nb) { const d = Number(a[i]) - Number(b[i]); if (d) return Math.sign(d); continue; }
    if (na !== nb) return na ? -1 : 1;
    if (a[i] !== b[i]) return a[i] < b[i] ? -1 : 1;
  }
  return 0;
}

export function compareVersions(a: Version, b: Version): number {
  return Math.sign(a.major - b.major) || Math.sign(a.minor - b.minor) || Math.sign(a.patch - b.patch) || comparePre(a.pre, b.pre);
}

type Test = (v: Version) => boolean;

/** A possibly partial version: missing parts are wildcards. */
function partial(s: string): { major: number | null; minor: number | null; patch: number | null; pre: string[] } | null {
  const m = /^v?(\d{1,9}|[xX*])(?:\.(\d{1,9}|[xX*]))?(?:\.(\d{1,9}|[xX*]))?(?:-([0-9A-Za-z.-]{1,64}))?$/.exec(s);
  if (!m) return null;
  const n = (x: string | undefined) => (x === undefined || /^[xX*]$/.test(x) ? null : Number(x));
  const major = n(m[1]), minor = major === null ? null : n(m[2]), patch = minor === null ? null : n(m[3]);
  return { major, minor, patch, pre: m[4] && patch !== null ? m[4].split(".") : [] };
}

const v = (major: number, minor: number, patch: number, pre: string[] = []): Version => ({ major, minor, patch, pre });

function comparator(token: string): Test | null {
  if (token === "stable") return (x) => x.pre.length === 0;
  if (token === "*" || token === "x" || token === "X") return () => true;
  const m = /^(>=|<=|>|<|=|\^|~)?(.+)$/.exec(token);
  if (!m) return null;
  const op = m[1] ?? "", p = partial(m[2]);
  if (!p) return null;
  const lo = v(p.major ?? 0, p.minor ?? 0, p.patch ?? 0, p.pre);
  // The exclusive upper bound of the wildcard range a partial version names (2 → <3.0.0, 2.4 → <2.5.0).
  const wildUpper = p.major === null ? null : p.minor === null ? v(p.major + 1, 0, 0) : p.patch === null ? v(p.major, p.minor + 1, 0) : null;
  const ge = (x: Version) => compareVersions(x, lo) >= 0;
  switch (op) {
    case ">=": return ge;
    case ">": return wildUpper ? (x) => compareVersions(x, wildUpper) >= 0 : (x) => compareVersions(x, lo) > 0;
    case "<": return (x) => compareVersions(x, lo) < 0;
    case "<=": return wildUpper ? (x) => compareVersions(x, wildUpper) < 0 : (x) => compareVersions(x, lo) <= 0;
    case "^": {
      if (p.major === null) return () => true;
      const hi = p.major > 0 || p.minor === null ? v(p.major + 1, 0, 0) : p.minor > 0 || p.patch === null ? v(0, p.minor + 1, 0) : v(0, 0, (p.patch ?? 0) + 1);
      return (x) => ge(x) && compareVersions(x, hi) < 0;
    }
    case "~": {
      if (p.major === null) return () => true;
      const hi = p.minor === null ? v(p.major + 1, 0, 0) : v(p.major, p.minor + 1, 0);
      return (x) => ge(x) && compareVersions(x, hi) < 0;
    }
    default: // "=" or a bare version: exact, or the wildcard range of a partial version
      if (p.major === null) return () => true;
      return wildUpper ? (x) => ge(x) && compareVersions(x, wildUpper) < 0 : (x) => compareVersions(x, lo) === 0;
  }
}

/** Compile a range; null when any part of it is not understood (an unreadable rule refuses every deploy). */
export function parseVersionRange(range: string): Test | null {
  const text = range.trim();
  if (!text || text.length > 200) return null;
  const alternatives: Test[] = [];
  for (const alt of text.split("||")) {
    // Allow ">= 2.0.0" with a space after the operator.
    const tokens = alt.trim().replace(/(>=|<=|>|<|=|\^|~)\s+/g, "$1").split(/\s+/).filter(Boolean);
    if (!tokens.length) return null;
    const tests = tokens.map(comparator);
    if (tests.some((t) => t === null)) return null;
    alternatives.push((x) => (tests as Test[]).every((t) => t(x)));
  }
  return (x) => alternatives.some((t) => t(x));
}

/** The environment's version rule, or null when it has none. */
export function versionRuleOf(tags: readonly string[] | null | undefined): string | null {
  const tag = (tags ?? []).find((t) => t.startsWith(VERSION_RULE_PREFIX));
  return tag ? tag.slice(VERSION_RULE_PREFIX.length).trim() : null;
}

export type VersionRuleDecision = { ok: true } | { ok: false; error: "version_rule_requires_tag" | "version_rule_not_met" | "version_rule_invalid"; rule: string; message: string };

/** Whether a deploy of this source may go to an environment with these tags. */
export function decideVersionRule(tags: readonly string[] | null | undefined, sourceKind: "branch" | "tag", sourceRef: string): VersionRuleDecision {
  const rule = versionRuleOf(tags);
  if (rule === null) return { ok: true };
  const test = parseVersionRange(rule);
  if (!test) return { ok: false, error: "version_rule_invalid", rule, message: `The environment's version rule "${rule}" can't be read, so nothing deploys here until it is fixed.` };
  if (sourceKind !== "tag") return { ok: false, error: "version_rule_requires_tag", rule, message: `This environment only takes tagged versions matching "${rule}". Deploy a Git tag, not a branch.` };
  const version = parseVersion(sourceRef);
  if (!version || !test(version)) return { ok: false, error: "version_rule_not_met", rule, message: `Tag ${sourceRef} does not match this environment's version rule "${rule}".` };
  return { ok: true };
}
