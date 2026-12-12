/**
 * V19 Hosting build filters: which pushes build, like Render's build filters and Vercel's ignored build step.
 * Pure rules, safe in the browser; the setting is saved by hostingRoutingStore.ts and applied to Git auto-deploy
 * (hostingOpsStore.ts) and branch previews (hostingApps.ts).
 *
 * - Watched paths (`include`): when set, a push builds only if it changed a file matching one of them. They take the
 *   place of the root-directory rule.
 * - Ignored paths (`ignore`): changed files matching them don't count (docs, tests, READMEs).
 * - A commit message with [skip deploy] or [v19 skip] never builds, whatever it changed.
 *
 * Patterns are paths from the repository root: `*` is anything inside one folder, `**` any number of folders.
 * When GitHub leaves the list of changed files incomplete (forced or large pushes, a new branch) V19 builds: a
 * filter never skips a push it can't read. Pull request previews always build (GitHub's pull request event has no
 * file list), and deploys a person starts, deploy hooks and promotions are never filtered.
 * The setting lives in the app's routing JSON (`routing.buildFilters = { include, ignore }`).
 */

export const MAX_FILTER_PATTERNS = 20;
export const SKIP_WORDS = ["[skip deploy]", "[deploy skip]", "[v19 skip]", "[skip v19]"] as const;

const PATTERN_RE = /^[A-Za-z0-9._@+\-*/ ]{1,120}$/;

export interface BuildFilters { include: string[]; ignore: string[] }
export const NO_BUILD_FILTERS: BuildFilters = { include: [], ignore: [] };

function clean(p: string): string { return p.trim().replace(/^\.\/+/, "").replace(/^\/+/, ""); }

export function filterPatternOk(p: unknown): p is string {
  if (typeof p !== "string") return false;
  const c = clean(p);
  return PATTERN_RE.test(c) && !c.split("/").some((s) => s === ".." || s === ".") && !c.includes("//") && !/\*{3,}/.test(c);
}

function listOf(raw: unknown): string[] {
  return Array.isArray(raw) ? [...new Set(raw.filter(filterPatternOk).map(clean))].slice(0, MAX_FILTER_PATTERNS) : [];
}

/** What was saved; invalid patterns are dropped. */
export function buildFiltersOf(routing: unknown): BuildFilters {
  const r = routing && typeof routing === "object" && !Array.isArray(routing) ? (routing as Record<string, unknown>).buildFilters : null;
  if (!r || typeof r !== "object" || Array.isArray(r)) return NO_BUILD_FILTERS;
  const o = r as Record<string, unknown>;
  return { include: listOf(o.include), ignore: listOf(o.ignore) };
}

export type BuildFiltersError = "build_filter_invalid" | "too_many_build_filters" | "build_filter_ignores_everything";

export function validateBuildFilters(raw: unknown): { ok: true; value: BuildFilters } | { ok: false; error: BuildFiltersError } {
  const o = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : null;
  if (!o) return { ok: false, error: "build_filter_invalid" };
  const value: BuildFilters = { include: [], ignore: [] };
  for (const key of ["include", "ignore"] as const) {
    const list = o[key] === undefined || o[key] === null ? [] : o[key];
    if (!Array.isArray(list)) return { ok: false, error: "build_filter_invalid" };
    const items = list.map((x) => (typeof x === "string" ? x.trim() : x)).filter((x) => x !== "");
    if (!items.every(filterPatternOk)) return { ok: false, error: "build_filter_invalid" };
    const unique = [...new Set((items as string[]).map(clean))];
    if (unique.length > MAX_FILTER_PATTERNS) return { ok: false, error: "too_many_build_filters" };
    value[key] = unique;
  }
  // "**" or "*/**"-style ignores would skip every push: refuse them rather than silently stop deploying.
  if (value.ignore.some((p) => /^(\*\*?\/?)+$/.test(p))) return { ok: false, error: "build_filter_ignores_everything" };
  return { ok: true, value };
}

/** Glob → RegExp: `**` any folders (or none), `*` anything inside one folder; a pattern without `*` also matches everything under it as a folder. */
function patternRe(p: string): RegExp {
  let out = "";
  for (let i = 0; i < p.length; i++) {
    const ch = p[i];
    if (ch === "*" && p[i + 1] === "*") {
      const slash = p[i + 2] === "/";
      out += slash ? "(?:.*/)?" : ".*";
      i += slash ? 2 : 1;
    } else if (ch === "*") out += "[^/]*";
    else out += ch.replace(/[.+?^${}()|[\]\\]/g, "\\$&");
  }
  const folder = !p.includes("*") ? "(?:/.*)?" : "";
  return new RegExp(`^${out.replace(/\/$/, "")}${folder || (p.endsWith("/") ? "(?:/.*)?" : "")}$`);
}

export function pathMatches(patterns: readonly string[], file: string): boolean {
  return patterns.some((p) => patternRe(p).test(file));
}

/** The files a GitHub push changed, or null when GitHub left the list incomplete. */
export function pushFiles(payload: unknown): string[] | null {
  const p = (payload && typeof payload === "object" ? payload : {}) as { commits?: unknown; forced?: unknown; created?: unknown };
  if (p.forced === true || p.created === true || !Array.isArray(p.commits) || p.commits.length === 0 || p.commits.length >= 20) return null;
  const files: string[] = [];
  for (const c of p.commits) {
    const commit = (c && typeof c === "object" ? c : {}) as Record<string, unknown>;
    for (const key of ["added", "removed", "modified"]) {
      const list = commit[key];
      if (!Array.isArray(list)) return null;
      for (const f of list) if (typeof f === "string") files.push(f);
    }
  }
  return files.length ? files : null;
}

/** The head commit's message (first 2,000 characters), "" when the push has none. */
export function pushMessage(payload: unknown): string {
  const p = (payload && typeof payload === "object" ? payload : {}) as { head_commit?: { message?: unknown } | null };
  return typeof p.head_commit?.message === "string" ? p.head_commit.message.slice(0, 2000) : "";
}

export function hasSkipWord(message: string): boolean {
  const m = message.toLowerCase();
  return SKIP_WORDS.some((w) => m.includes(w));
}

export type BuildSkip = "skip_word" | "only_ignored" | "not_watched" | "outside_root";

/**
 * Whether a push builds. `files` null = not known, which builds unless the message says to skip. Without watched
 * paths, the root-directory rule applies to what's left after ignored paths: files at the repository's top level
 * (shared lockfiles and configs) count for every app.
 */
export function buildSkip(input: { files: string[] | null; message: string; filters: BuildFilters; rootDirectory: string }): BuildSkip | null {
  if (hasSkipWord(input.message)) return "skip_word";
  if (!input.files) return null;
  const counted = input.files.filter((f) => !pathMatches(input.filters.ignore, f));
  if (!counted.length) return "only_ignored";
  if (input.filters.include.length) return counted.some((f) => pathMatches(input.filters.include, f)) ? null : "not_watched";
  const root = input.rootDirectory.replace(/^\.\/+/, "").replace(/\/+$/, "");
  if (!root || root === ".") return null;
  return counted.some((f) => !f.includes("/") || f === root || f.startsWith(`${root}/`)) ? null : "outside_root";
}

export const BUILD_SKIP_TEXT: Record<BuildSkip, string> = {
  skip_word: "its commit message asks to skip deploys",
  only_ignored: "it changed only ignored paths",
  not_watched: "it changed none of the watched paths",
  outside_root: "it changed nothing in the app's folder",
};

export function describeBuildFilters(f: BuildFilters): string {
  const parts: string[] = [];
  if (f.include.length) parts.push(`builds only when ${f.include.join(", ")} change`);
  if (f.ignore.length) parts.push(`ignores changes to ${f.ignore.join(", ")}`);
  return parts.length ? parts.join("; ") : "every push builds (except [skip deploy] commits)";
}
