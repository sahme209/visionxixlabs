/**
 * CODEOWNERS for V19 Code (Forgejo / Gitea). Pure: no I/O.
 *
 * Two dialects, picked by where the file lives:
 * - Forgejo / Gitea (`.forgejo/CODEOWNERS`, `.gitea/CODEOWNERS`, `CODEOWNERS`,
 *   `docs/CODEOWNERS`): each pattern is a regular expression matched against
 *   the whole path; a leading `!` means "files that do NOT match". Every
 *   matching line adds its owners.
 * - GitHub (`.github/CODEOWNERS`, for repositories moved from GitHub with the
 *   file unchanged): gitignore-style globs, and the last matching line wins.
 *
 * Owners are `@user` or `@org/team`. Email owners are not supported by Forgejo
 * and are ignored here too.
 */

export type CodeOwnersDialect = "forgejo" | "github";

/** Where V19 looks, in order. The first file found is used. */
export const CODE_OWNERS_PATHS: ReadonlyArray<{ path: string; dialect: CodeOwnersDialect }> = [
  { path: ".forgejo/CODEOWNERS", dialect: "forgejo" },
  { path: ".gitea/CODEOWNERS", dialect: "forgejo" },
  { path: "CODEOWNERS", dialect: "forgejo" },
  { path: "docs/CODEOWNERS", dialect: "forgejo" },
  { path: ".github/CODEOWNERS", dialect: "github" },
];

export interface CodeOwnersRule {
  matcher: RegExp;
  negative: boolean;
  /** `user` or `org/team`, lower case, without `@`. */
  owners: string[];
}

export interface CodeOwnersFile {
  dialect: CodeOwnersDialect;
  rules: CodeOwnersRule[];
  /** Lines V19 could not read (bad pattern, no owners). */
  skippedLines: number[];
}

const MAX_RULES = 500;
const OWNER = /^@([A-Za-z0-9_][A-Za-z0-9_.-]{0,254})(?:\/([A-Za-z0-9_][A-Za-z0-9_.-]{0,254}))?$/;

function ownersOf(tokens: string[]): string[] {
  const out: string[] = [];
  for (const token of tokens) {
    const m = OWNER.exec(token);
    if (!m) continue;
    const owner = (m[2] ? `${m[1]}/${m[2]}` : m[1]).toLowerCase();
    if (!out.includes(owner)) out.push(owner);
  }
  return out;
}

function escapeRegex(text: string): string {
  return text.replace(/[.+^${}()|[\]\\]/g, "\\$&");
}

/** gitignore-style glob (GitHub CODEOWNERS) to an anchored regular expression. */
export function globToRegExp(pattern: string): RegExp | null {
  let p = pattern.trim();
  if (!p || p.startsWith("!")) return null; // GitHub CODEOWNERS has no negation
  const directory = p.endsWith("/");
  if (directory) p = p.replace(/\/+$/, "");
  const anchored = p.startsWith("/") || p.replace(/^\/+/, "").includes("/");
  p = p.replace(/^\/+/, "");
  if (!p) return null;
  let body = "";
  for (let i = 0; i < p.length; i += 1) {
    const ch = p[i];
    if (ch === "*" && p[i + 1] === "*") {
      const slash = p[i + 2] === "/";
      body += slash ? "(?:.*/)?" : ".*";
      i += slash ? 2 : 1;
    } else if (ch === "*") body += "[^/]*";
    else if (ch === "?") body += "[^/]";
    else body += escapeRegex(ch);
  }
  const prefix = anchored ? "^" : "^(?:.*/)?";
  // A pattern names a file or a directory; a directory covers everything under it.
  const suffix = directory ? "/.*$" : "(?:/.*)?$";
  try { return new RegExp(prefix + body + suffix); } catch { return null; }
}

export function parseCodeOwners(text: string, dialect: CodeOwnersDialect): CodeOwnersFile {
  const rules: CodeOwnersRule[] = [];
  const skippedLines: number[] = [];
  const lines = text.split(/\r?\n/);
  for (let index = 0; index < lines.length && rules.length < MAX_RULES; index += 1) {
    const line = lines[index].trim();
    if (!line || line.startsWith("#")) continue;
    const tokens = line.split(/\s+/);
    const pattern = tokens[0];
    const owners = ownersOf(tokens.slice(1).filter((token) => !token.startsWith("#")));
    if (owners.length === 0) { skippedLines.push(index + 1); continue; }
    if (dialect === "forgejo") {
      const negative = pattern.startsWith("!");
      const source = negative ? pattern.slice(1) : pattern;
      if (!source || source.length > 1024) { skippedLines.push(index + 1); continue; }
      try {
        rules.push({ matcher: new RegExp(`^(?:${source})$`), negative, owners });
      } catch {
        skippedLines.push(index + 1);
      }
    } else {
      const matcher = globToRegExp(pattern);
      if (!matcher) { skippedLines.push(index + 1); continue; }
      rules.push({ matcher, negative: false, owners });
    }
  }
  return { dialect, rules, skippedLines };
}

/** Owners (`user` or `org/team`) of one changed file; empty when nobody owns it. */
export function ownersForPath(file: CodeOwnersFile, path: string): string[] {
  const clean = path.replace(/^\/+/, "");
  if (file.dialect === "github") {
    let owners: string[] = [];
    for (const rule of file.rules) if (rule.matcher.test(clean)) owners = rule.owners;
    return owners;
  }
  const owners: string[] = [];
  for (const rule of file.rules) {
    const hit = rule.matcher.test(clean);
    if (rule.negative ? !hit : hit) for (const owner of rule.owners) if (!owners.includes(owner)) owners.push(owner);
  }
  return owners;
}
