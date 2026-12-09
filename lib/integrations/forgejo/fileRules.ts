/**
 * File rules for V19 Code pull requests. Pure.
 *
 * GitHub's rulesets can refuse pushes that touch certain paths, add certain
 * file types or add files over a size. Gitea and Forgejo have none of these,
 * so V19 adds them per environment, each a tag on the environment a branch
 * deploys to, enforced in `v19/merge-check` and again on every merge from V19:
 *
 * - `merge:path-block:<pattern>` (up to 10): a pull request may not change,
 *   add, delete or rename away any file matching the pattern (CODEOWNERS-style
 *   glob: `*`, `**`, `?`, a trailing `/` for a folder).
 * - `merge:ext-block:<ext>` (up to 10): a pull request may not add or change a
 *   file ending in that extension (deleting one is fine).
 * - `merge:max-file-kb:<n>`: no added or changed file may be larger than n KB.
 *
 * Whatever V19 can't read (more changed files than it checks, a file size it
 * couldn't find) means the file rules don't pass.
 */

import { globToRegExp } from "./codeOwners";

export const PATH_TAG_PREFIX = "merge:path-block:" as const;
export const EXT_TAG_PREFIX = "merge:ext-block:" as const;
export const SIZE_TAG_PREFIX = "merge:max-file-kb:" as const;

export const MAX_PATH_PATTERNS = 10;
export const MAX_EXTENSIONS = 10;
export const MIN_FILE_KB = 1;
/** 100 MB, the size where Git hosts usually refuse a file anyway. */
export const MAX_FILE_KB = 102_400;
/** At most this many offending files are named in the check's evidence. */
export const MAX_NAMED_FILES = 20;

export interface FileRuleSettings {
  /** Path patterns nobody may change in a pull request. */
  paths: string[];
  /** Lower-case extensions without the dot, e.g. `exe`, `tar.gz`. */
  extensions: string[];
  /** Largest added or changed file, in KB; null = no limit. */
  maxFileKb: number | null;
}

export const DEFAULT_FILE_RULES: FileRuleSettings = { paths: [], extensions: [], maxFileKb: null };

const PATTERN_CHARS = /^[A-Za-z0-9_.\-/*?@+]{1,80}$/;
const EXTENSION = /^[a-z0-9][a-z0-9_-]{0,15}(?:\.[a-z0-9][a-z0-9_-]{0,15})?$/;

/** A cleaned path pattern, or null when it isn't one V19 accepts. */
export function normalizePathPattern(input: string): string | null {
  const pattern = input.trim();
  if (!PATTERN_CHARS.test(pattern)) return null;
  if (pattern.split("/").some((part) => part === "..")) return null;
  // A pattern that matches every file would block every pull request.
  if (/^\/?(?:\*\*?\/?)+$/.test(pattern)) return null;
  return globToRegExp(pattern) ? pattern : null;
}

/** A cleaned extension ("EXE", ".exe" and "exe" are all `exe`), or null. */
export function normalizeExtension(input: string): string | null {
  const extension = input.trim().toLowerCase().replace(/^\*?\./, "");
  return EXTENSION.test(extension) ? extension : null;
}

/** The rules an environment's tags switch on. Malformed tags are ignored. */
export function fileRulesFromTags(tags: readonly string[]): FileRuleSettings {
  const paths: string[] = [];
  const extensions: string[] = [];
  let maxFileKb: number | null = null;
  for (const tag of tags) {
    if (tag.startsWith(PATH_TAG_PREFIX)) {
      const pattern = normalizePathPattern(tag.slice(PATH_TAG_PREFIX.length));
      if (pattern && !paths.includes(pattern) && paths.length < MAX_PATH_PATTERNS) paths.push(pattern);
    } else if (tag.startsWith(EXT_TAG_PREFIX)) {
      const extension = normalizeExtension(tag.slice(EXT_TAG_PREFIX.length));
      if (extension && !extensions.includes(extension) && extensions.length < MAX_EXTENSIONS) extensions.push(extension);
    } else if (tag.startsWith(SIZE_TAG_PREFIX)) {
      const value = tag.slice(SIZE_TAG_PREFIX.length);
      if (/^[1-9][0-9]{0,5}$/.test(value) && Number(value) <= MAX_FILE_KB) {
        maxFileKb = maxFileKb === null ? Number(value) : Math.min(maxFileKb, Number(value));
      }
    }
  }
  return { paths: paths.sort(), extensions: extensions.sort(), maxFileKb };
}

export type FileRuleInputError = "path_invalid" | "too_many_paths" | "extension_invalid" | "too_many_extensions" | "size_invalid";

/** Checks what a person asked for; the cleaned settings or why it was refused. */
export function parseFileRuleInput(input: { paths?: unknown; extensions?: unknown; maxFileKb?: unknown }):
  { ok: true; settings: FileRuleSettings } | { ok: false; error: FileRuleInputError } {
  if (!Array.isArray(input.paths)) return { ok: false, error: "path_invalid" };
  const paths: string[] = [];
  for (const raw of input.paths) {
    const pattern = typeof raw === "string" ? normalizePathPattern(raw) : null;
    if (!pattern) return { ok: false, error: "path_invalid" };
    if (!paths.includes(pattern)) paths.push(pattern);
  }
  if (paths.length > MAX_PATH_PATTERNS) return { ok: false, error: "too_many_paths" };
  if (!Array.isArray(input.extensions)) return { ok: false, error: "extension_invalid" };
  const extensions: string[] = [];
  for (const raw of input.extensions) {
    const extension = typeof raw === "string" ? normalizeExtension(raw) : null;
    if (!extension) return { ok: false, error: "extension_invalid" };
    if (!extensions.includes(extension)) extensions.push(extension);
  }
  if (extensions.length > MAX_EXTENSIONS) return { ok: false, error: "too_many_extensions" };
  const size = input.maxFileKb ?? null;
  if (size !== null && (typeof size !== "number" || !Number.isInteger(size) || size < MIN_FILE_KB || size > MAX_FILE_KB)) {
    return { ok: false, error: "size_invalid" };
  }
  return { ok: true, settings: { paths: paths.sort(), extensions: extensions.sort(), maxFileKb: size as number | null } };
}

/** The environment's tags with these rules; other tags untouched. */
export function withFileRuleTags(tags: readonly string[], settings: FileRuleSettings): string[] {
  const rest = tags.filter((tag) => !tag.startsWith(PATH_TAG_PREFIX) && !tag.startsWith(EXT_TAG_PREFIX) && !tag.startsWith(SIZE_TAG_PREFIX));
  return [
    ...rest,
    ...settings.paths.map((pattern) => `${PATH_TAG_PREFIX}${pattern}`),
    ...settings.extensions.map((extension) => `${EXT_TAG_PREFIX}${extension}`),
    ...(settings.maxFileKb !== null ? [`${SIZE_TAG_PREFIX}${settings.maxFileKb}`] : []),
  ];
}

export function sameFileRules(a: FileRuleSettings, b: FileRuleSettings): boolean {
  return a.paths.join("\n") === b.paths.join("\n") && a.extensions.join(",") === b.extensions.join(",") && a.maxFileKb === b.maxFileKb;
}

export function hasFileRules(settings: FileRuleSettings): boolean {
  return settings.paths.length > 0 || settings.extensions.length > 0 || settings.maxFileKb !== null;
}

/** The strictest combination of several environments' rules. */
export function combineFileRules(list: readonly FileRuleSettings[]): FileRuleSettings {
  const sizes = list.map((settings) => settings.maxFileKb).filter((size): size is number => size !== null);
  return {
    paths: [...new Set(list.flatMap((settings) => settings.paths))].sort(),
    extensions: [...new Set(list.flatMap((settings) => settings.extensions))].sort(),
    maxFileKb: sizes.length > 0 ? Math.min(...sizes) : null,
  };
}

/** One changed file of a pull request, as V19 read it. */
export interface ChangedFileFacts {
  path: string;
  /** The file's earlier path when it was renamed or copied. */
  previousPath: string | null;
  /** Server status: added, modified, deleted, renamed, copied, … */
  status: string;
  /** Bytes at the head commit; null when not read (or deleted). */
  size: number | null;
}

export interface FileEvidence {
  /** False when V19 couldn't read every changed file (or a size the rule needs); then the file rules don't pass. */
  complete: boolean;
  files: readonly ChangedFileFacts[];
}

export const UNREADABLE_FILES: FileEvidence = { complete: false, files: [] };

export interface FileRuleFindings {
  /** Changed files under a protected path. */
  protectedPaths: string[];
  /** Added or changed files with a blocked extension. */
  blockedTypes: string[];
  /** "path (size)" of added or changed files over the limit. */
  tooLarge: string[];
  /** A file the size rule needs has no size. */
  sizeMissing: boolean;
}

function clean(path: string): string {
  return path.replace(/^\/+/, "");
}

function isDeleted(file: ChangedFileFacts): boolean {
  return file.status.toLowerCase() === "deleted" || file.status.toLowerCase() === "removed";
}

export function formatSize(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${Math.ceil(bytes / 1024)} KB`;
}

/** Which changed files break the file rules. */
export function fileRuleFindings(files: readonly ChangedFileFacts[], settings: FileRuleSettings): FileRuleFindings {
  const matchers = settings.paths.map((pattern) => globToRegExp(pattern)).filter((matcher): matcher is RegExp => matcher !== null);
  const protectedPaths: string[] = [];
  const blockedTypes: string[] = [];
  const tooLarge: string[] = [];
  let sizeMissing = false;
  for (const file of files) {
    const touched = [file.path, ...(file.previousPath ? [file.previousPath] : [])].map(clean);
    if (matchers.length > 0 && touched.some((path) => matchers.some((matcher) => matcher.test(path)))) protectedPaths.push(clean(file.path));
    if (isDeleted(file)) continue;
    const name = (clean(file.path).split("/").pop() ?? "").toLowerCase();
    if (settings.extensions.some((extension) => name.endsWith(`.${extension}`) && name.length > extension.length + 1)) blockedTypes.push(clean(file.path));
    if (settings.maxFileKb !== null) {
      if (file.size === null) sizeMissing = true;
      else if (file.size > settings.maxFileKb * 1024) tooLarge.push(`${clean(file.path)} (${formatSize(file.size)})`);
    }
  }
  return {
    protectedPaths: protectedPaths.slice(0, MAX_NAMED_FILES),
    blockedTypes: blockedTypes.slice(0, MAX_NAMED_FILES),
    tooLarge: tooLarge.slice(0, MAX_NAMED_FILES),
    sizeMissing,
  };
}

/** One sentence describing an environment's rules, for the settings panel. */
export function fileRulesLine(settings: FileRuleSettings): string {
  const parts: string[] = [];
  if (settings.paths.length > 0) parts.push(`${settings.paths.length} protected path${settings.paths.length === 1 ? "" : "s"}`);
  if (settings.extensions.length > 0) parts.push(`no ${settings.extensions.map((extension) => `.${extension}`).join(", ")}`);
  if (settings.maxFileKb !== null) parts.push(`files up to ${settings.maxFileKb >= 1024 && settings.maxFileKb % 1024 === 0 ? `${settings.maxFileKb / 1024} MB` : `${settings.maxFileKb} KB`}`);
  return parts.length === 0 ? "Off" : parts.join(" · ");
}
