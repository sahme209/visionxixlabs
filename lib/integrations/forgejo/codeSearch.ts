/**
 * Code search across V19 Code repositories. Pure: parses the query and
 * matches it against files already read from repository snapshots.
 *
 * Query syntax (like GitHub's):
 *   retry backoff          both words on one line, any case
 *   "charge failed"        the exact phrase
 *   /retr(y|ies)\s+\d/     a regular expression (case-insensitive)
 *   repo:acme/api          only that repository (or repo:api)
 *   path:src/payments      only paths containing that text
 *   lang:ts  ext:yml       only those file types
 *   case:yes               match case
 */

export const MAX_RESULT_FILES = 100;
export const MATCHES_SHOWN_PER_FILE = 5;
export const MAX_LINE_CHARS = 240;
const MAX_REGEX_LENGTH = 120;

const LANGUAGES: Record<string, string[]> = {
  ts: ["ts", "tsx", "mts", "cts"], typescript: ["ts", "tsx", "mts", "cts"],
  js: ["js", "jsx", "mjs", "cjs"], javascript: ["js", "jsx", "mjs", "cjs"],
  py: ["py"], python: ["py"], go: ["go"], rust: ["rs"], rs: ["rs"], java: ["java"], kotlin: ["kt", "kts"],
  swift: ["swift"], ruby: ["rb"], rb: ["rb"], php: ["php"], cs: ["cs"], csharp: ["cs"], c: ["c", "h"], cpp: ["cc", "cpp", "cxx", "hpp", "hh"],
  sql: ["sql"], yaml: ["yml", "yaml"], yml: ["yml", "yaml"], json: ["json"], md: ["md", "mdx"], markdown: ["md", "mdx"],
  css: ["css", "scss"], html: ["html", "htm"], sh: ["sh", "bash", "zsh"], shell: ["sh", "bash", "zsh"], tf: ["tf", "tfvars"], terraform: ["tf", "tfvars"],
  dockerfile: ["dockerfile"], toml: ["toml"],
};

export interface CodeQuery {
  /** What the user typed, trimmed. */
  raw: string;
  /** Words that must all appear on a line (lower-cased unless caseSensitive). */
  words: string[];
  phrase: string | null;
  regex: RegExp | null;
  repo: string | null;
  path: string | null;
  extensions: string[] | null;
  caseSensitive: boolean;
}

export type ParsedQuery = { ok: true; query: CodeQuery } | { ok: false; error: "empty_query" | "query_too_short" | "invalid_regex" | "unsafe_regex" };

/** Nested quantifiers like (a+)+ can take forever on some lines; refuse them. */
function unsafeRegex(source: string): boolean {
  return /\((?:[^()\\]|\\.)*[+*}](?:[^()\\]|\\.)*\)\s*(?:[+*]|\{\d)/.test(source) || /(\\[dws]|\.)[+*]\s*\1[+*]/.test(source);
}

export function parseCodeQuery(input: string): ParsedQuery {
  const raw = input.trim().slice(0, 300);
  if (!raw) return { ok: false, error: "empty_query" };
  let rest = raw;
  let regexSource: string | null = null;
  const regexMatch = /(?:^|\s)\/((?:[^/\\]|\\.)+)\/(?=\s|$)/.exec(rest);
  if (regexMatch) { regexSource = regexMatch[1]; rest = rest.replace(regexMatch[0], " "); }
  let phrase: string | null = null;
  const phraseMatch = /"([^"]+)"/.exec(rest);
  if (phraseMatch) { phrase = phraseMatch[1]; rest = rest.replace(phraseMatch[0], " "); }
  let repo: string | null = null;
  let path: string | null = null;
  let extensions: string[] | null = null;
  let caseSensitive = false;
  const words: string[] = [];
  for (const token of rest.split(/\s+/).filter(Boolean)) {
    const colon = token.indexOf(":");
    const key = colon > 0 ? token.slice(0, colon).toLowerCase() : "";
    const value = colon > 0 ? token.slice(colon + 1) : "";
    if (key === "repo" && value) repo = value.toLowerCase();
    else if (key === "path" && value) path = value.toLowerCase().replace(/^\/+/, "");
    else if ((key === "lang" || key === "language") && value) extensions = [...(extensions ?? []), ...(LANGUAGES[value.toLowerCase()] ?? [value.toLowerCase()])];
    else if (key === "ext" && value) extensions = [...(extensions ?? []), value.toLowerCase().replace(/^\./, "")];
    else if (key === "case") caseSensitive = /^(yes|true|on)$/i.test(value);
    else words.push(token);
  }
  if (!caseSensitive) {
    for (let i = 0; i < words.length; i += 1) words[i] = words[i].toLowerCase();
    if (phrase) phrase = phrase.toLowerCase();
  }
  let regex: RegExp | null = null;
  if (regexSource !== null) {
    if (regexSource.length > MAX_REGEX_LENGTH || unsafeRegex(regexSource)) return { ok: false, error: "unsafe_regex" };
    try { regex = new RegExp(regexSource, caseSensitive ? "g" : "gi"); } catch { return { ok: false, error: "invalid_regex" }; }
  }
  if (!regex && !phrase && words.length === 0) {
    if (path || extensions) return { ok: true, query: { raw, words, phrase, regex, repo, path, extensions, caseSensitive } };
    return { ok: false, error: "empty_query" };
  }
  const longest = Math.max(phrase?.length ?? 0, ...words.map((word) => word.length), regex ? 3 : 0);
  if (longest < 2) return { ok: false, error: "query_too_short" };
  return { ok: true, query: { raw, words, phrase, regex, repo, path, extensions, caseSensitive } };
}

export function repoMatches(query: CodeQuery, owner: string, name: string): boolean {
  if (!query.repo) return true;
  const full = `${owner}/${name}`.toLowerCase();
  return query.repo.includes("/") ? full === query.repo : name.toLowerCase() === query.repo;
}

function extensionOf(path: string): string {
  const base = path.slice(path.lastIndexOf("/") + 1).toLowerCase();
  if (base === "dockerfile" || base.startsWith("dockerfile.")) return "dockerfile";
  const dot = base.lastIndexOf(".");
  return dot > 0 ? base.slice(dot + 1) : "";
}

export function pathMatches(query: CodeQuery, path: string): boolean {
  if (query.path && !path.toLowerCase().includes(query.path)) return false;
  if (query.extensions && !query.extensions.includes(extensionOf(path))) return false;
  return true;
}

/** Where the query hits on one line, as [start, end) ranges; null when it doesn't. */
export function matchLine(query: CodeQuery, line: string): Array<[number, number]> | null {
  const hay = query.caseSensitive ? line : line.toLowerCase();
  const ranges: Array<[number, number]> = [];
  // Every place each needle appears (up to 20), so all of them are highlighted.
  const all = (needle: string): boolean => {
    let at = hay.indexOf(needle);
    if (at < 0) return false;
    for (let count = 0; at >= 0 && count < 20; count += 1) {
      ranges.push([at, at + needle.length]);
      at = hay.indexOf(needle, at + needle.length);
    }
    return true;
  };
  if (query.phrase && !all(query.phrase)) return null;
  for (const word of query.words) if (!all(word)) return null;
  if (query.regex) {
    query.regex.lastIndex = 0;
    let found = false;
    for (let match = query.regex.exec(line), guard = 0; match && guard < 20; match = query.regex.exec(line), guard += 1) {
      found = true;
      ranges.push([match.index, match.index + Math.max(match[0].length, 1)]);
      if (match[0].length === 0) query.regex.lastIndex += 1;
    }
    if (!found) return null;
  }
  return ranges.sort((a, b) => a[0] - b[0]);
}

/** Cuts a long line to a window around its first match, shifting the ranges. */
export function clipLine(line: string, ranges: Array<[number, number]>): { text: string; ranges: Array<[number, number]> } {
  const tabbed = line.replace(/\t/g, "  ");
  const shift = tabbed.length - line.length;
  const fixed = shift === 0 ? ranges : ranges.map(([a, b]) => {
    const before = (line.slice(0, a).match(/\t/g) ?? []).length;
    const inside = (line.slice(a, b).match(/\t/g) ?? []).length;
    return [a + before, b + before + inside] as [number, number];
  });
  if (tabbed.length <= MAX_LINE_CHARS) return { text: tabbed, ranges: fixed };
  const first = fixed[0]?.[0] ?? 0;
  const start = Math.max(0, Math.min(first - 40, tabbed.length - MAX_LINE_CHARS));
  const end = start + MAX_LINE_CHARS;
  const prefix = start > 0 ? "…" : "";
  const text = prefix + tabbed.slice(start, end) + (end < tabbed.length ? "…" : "");
  return {
    text,
    ranges: fixed.filter(([a]) => a >= start && a < end).map(([a, b]) => [a - start + prefix.length, Math.min(b, end) - start + prefix.length] as [number, number]),
  };
}

export interface CodeHit { line: number; text: string; ranges: Array<[number, number]> }
export interface CodeResult {
  owner: string;
  name: string;
  ref: string;
  path: string;
  /** The file name itself matched. */
  pathHit: boolean;
  hits: CodeHit[];
  totalHits: number;
}

export interface SearchableRepo { owner: string; name: string; ref: string; files: Array<{ path: string; text: string }> }

export function searchCode(query: CodeQuery, repos: SearchableRepo[], limits: { maxFiles?: number; perFile?: number } = {}): { results: CodeResult[]; filesSearched: number; totalFiles: number; truncated: boolean } {
  const maxFiles = limits.maxFiles ?? MAX_RESULT_FILES;
  const perFile = limits.perFile ?? MATCHES_SHOWN_PER_FILE;
  const results: CodeResult[] = [];
  let filesSearched = 0;
  let totalFiles = 0;
  const textQuery = Boolean(query.words.length || query.phrase || query.regex);
  for (const repo of repos) {
    if (!repoMatches(query, repo.owner, repo.name)) continue;
    for (const file of repo.files) {
      if (!pathMatches(query, file.path)) continue;
      filesSearched += 1;
      const pathRanges = textQuery && !query.regex ? matchLine(query, file.path) : null;
      const hits: CodeHit[] = [];
      let totalHits = 0;
      if (textQuery) {
        const lines = file.text.split("\n");
        for (let i = 0; i < lines.length; i += 1) {
          const line = lines[i].length > 4000 ? lines[i].slice(0, 4000) : lines[i];
          const ranges = matchLine(query, line.replace(/\r$/, ""));
          if (!ranges) continue;
          totalHits += 1;
          if (hits.length < perFile) hits.push({ line: i + 1, ...clipLine(line.replace(/\r$/, ""), ranges) });
        }
      }
      if (textQuery && totalHits === 0 && !pathRanges) continue;
      totalFiles += 1;
      if (results.length < maxFiles * 2) results.push({ owner: repo.owner, name: repo.name, ref: repo.ref, path: file.path, pathHit: Boolean(pathRanges), hits, totalHits });
    }
  }
  // File-name hits first, then the most matches, then shorter paths.
  results.sort((a, b) => Number(b.pathHit) - Number(a.pathHit) || b.totalHits - a.totalHits || a.path.length - b.path.length || a.path.localeCompare(b.path));
  return { results: results.slice(0, maxFiles), filesSearched, totalFiles, truncated: totalFiles > maxFiles };
}

export const SEARCH_ERROR_TEXT: Record<string, string> = {
  empty_query: "Type something to search for.",
  query_too_short: "Search for at least two characters.",
  invalid_regex: "That regular expression doesn't parse.",
  unsafe_regex: "That regular expression could run for too long (nested repeats or over 120 characters). Simplify it.",
};
