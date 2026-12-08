/**
 * Paste a .env file into an app's variables: parse it, then say for each
 * line what saving it would do. Pure; no I/O (safe in the browser).
 *
 * Rules:
 * - Blank lines and # comments are skipped; `export KEY=value` is accepted.
 * - "double quotes" understand \n, \t, \" and \\; 'single quotes' are literal;
 *   an unquoted value ends at " #" (an inline comment) and is trimmed.
 * - A name that V19 sets itself (PORT, V19_*) or that isn't a valid variable
 *   name is refused with its line number; the last of two same names wins.
 * - A value that looks like a credential (by its name or its shape) is held
 *   back: app variables are stored and shown as plain text, so credentials
 *   belong in V19 secrets. The person can keep one as plain text on purpose.
 */

const ENV_KEY_RE = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/;
const RESERVED = /^(PORT|V19_[A-Z0-9_]*)$/;
const SECRET_KEY_NAME = /PASS(WORD)?|SECRET|TOKEN|PRIVATE|CREDENTIAL|API_?KEY|_KEY$|DATABASE_URL|_DSN$/i;
const SECRET_SHAPE = /(gh[pousr]_[A-Za-z0-9]{20,}|github_pat_|sk-[A-Za-z0-9]{20,}|sk_(live|test)_|AKIA[0-9A-Z]{16}|xox[abpr]-|-----BEGIN [A-Z ]*PRIVATE KEY|:\/\/[^/\s:@]+:[^/\s@]+@)/;
export const MAX_PASTE_LINES = 500;
const MAX_VALUE = 4096;

export type PasteProblem = "no_equals" | "name_invalid" | "name_reserved" | "value_too_long" | "quote_unclosed";
export interface PasteEntry { key: string; value: string; line: number }
export interface Parsed { entries: PasteEntry[]; problems: Array<{ line: number; problem: PasteProblem; key?: string }>; duplicates: string[]; truncated: boolean }

function unquoteDouble(body: string): string {
  return body.replace(/\\(n|t|r|"|\\)/g, (_, c: string) => (c === "n" ? "\n" : c === "t" ? "\t" : c === "r" ? "\r" : c));
}

export function parseEnvPaste(text: string): Parsed {
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  const truncated = lines.length > MAX_PASTE_LINES;
  const byKey = new Map<string, PasteEntry>();
  const duplicates = new Set<string>();
  const problems: Parsed["problems"] = [];
  for (let i = 0; i < Math.min(lines.length, MAX_PASTE_LINES); i++) {
    const line = i + 1;
    const raw = lines[i].trim();
    if (!raw || raw.startsWith("#")) continue;
    const body = raw.replace(/^export\s+/, "");
    const eq = body.indexOf("=");
    if (eq <= 0) { problems.push({ line, problem: "no_equals" }); continue; }
    const key = body.slice(0, eq).trim();
    let rest = body.slice(eq + 1).trim();
    if (!ENV_KEY_RE.test(key)) { problems.push({ line, problem: "name_invalid", key }); continue; }
    if (RESERVED.test(key)) { problems.push({ line, problem: "name_reserved", key }); continue; }
    let value: string;
    const q = rest[0];
    if (q === '"' || q === "'") {
      let end = -1;
      for (let k = 1; k < rest.length; k++) {
        if (q === '"' && rest[k] === "\\") { k++; continue; }
        if (rest[k] === q) { end = k; break; }
      }
      if (end < 0) { problems.push({ line, problem: "quote_unclosed", key }); continue; }
      const inner = rest.slice(1, end);
      value = q === '"' ? unquoteDouble(inner) : inner;
    } else {
      const hash = rest.search(/\s#/);
      if (hash >= 0) rest = rest.slice(0, hash);
      value = rest.trim();
    }
    if (value.length > MAX_VALUE || value.includes("\u0000")) { problems.push({ line, problem: "value_too_long", key }); continue; }
    if (byKey.has(key)) duplicates.add(key);
    byKey.set(key, { key, value, line });
  }
  return { entries: [...byKey.values()], problems, duplicates: [...duplicates], truncated };
}

/** Whether a name or value looks like a credential. */
export function looksSecret(key: string, value: string): boolean {
  return SECRET_KEY_NAME.test(key) || SECRET_SHAPE.test(value);
}

export type PasteChange = "new" | "changed" | "same";
export interface PlanRow { key: string; value: string; line: number; change: PasteChange; secret: boolean; keep: boolean }
export interface PastePlan {
  rows: PlanRow[];
  /** Variables this scope would hold after saving; null when over the limit. */
  merged: Record<string, string> | null;
  counts: { new: number; changed: number; same: number; heldBack: number };
  overLimit: boolean;
  summary: string;
}

const PROBLEM_TEXT: Record<PasteProblem, string> = {
  no_equals: "has no NAME=value",
  name_invalid: "has a name that isn't a valid variable name",
  name_reserved: "sets a name V19 sets itself",
  value_too_long: "has a value over 4,096 characters",
  quote_unclosed: "opens a quote it never closes",
};
export function problemText(p: Parsed["problems"][number]): string {
  return `Line ${p.line}${p.key ? ` (${p.key})` : ""} ${PROBLEM_TEXT[p.problem]}, so it is skipped.`;
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/**
 * What saving the pasted entries into one scope would do. `keepPlain` names
 * credential-looking variables the person chose to keep as plain text anyway.
 */
export function planPaste(parsed: Parsed, existing: Record<string, string>, opts: { keepPlain?: ReadonlySet<string>; limit: number; scopeName: string }): PastePlan {
  const keep = opts.keepPlain ?? new Set<string>();
  const rows: PlanRow[] = parsed.entries.map((e) => {
    const change: PasteChange = !(e.key in existing) ? "new" : existing[e.key] === e.value ? "same" : "changed";
    const secret = looksSecret(e.key, e.value);
    return { ...e, change, secret, keep: !secret || keep.has(e.key) };
  });
  // Problems first in the eye: held-back, then new, changed, same.
  const rank = (r: PlanRow) => (!r.keep ? 0 : r.change === "new" ? 1 : r.change === "changed" ? 2 : 3);
  rows.sort((a, b) => rank(a) - rank(b) || a.line - b.line);
  const taken = rows.filter((r) => r.keep);
  const counts = {
    new: taken.filter((r) => r.change === "new").length,
    changed: taken.filter((r) => r.change === "changed").length,
    same: taken.filter((r) => r.change === "same").length,
    heldBack: rows.length - taken.length,
  };
  const merged = { ...existing };
  for (const r of taken) merged[r.key] = r.value;
  const overLimit = Object.keys(merged).length > opts.limit;
  const parts: string[] = [];
  if (counts.new) parts.push(`adds ${plural(counts.new, "variable")}`);
  if (counts.changed) parts.push(`changes ${counts.changed}`);
  let summary: string;
  if (rows.length === 0) summary = "Nothing to add yet. Paste lines like API_URL=https://api.example.com.";
  else if (overLimit) summary = `That would give ${opts.scopeName} ${Object.keys(merged).length} variables; the most is ${opts.limit}. Remove some lines first.`;
  else if (!parts.length) summary = counts.heldBack ? `Nothing new to save for ${opts.scopeName}; ${plural(counts.heldBack, "line")} held back.` : `${opts.scopeName} already has every one of these. Nothing to save.`;
  else summary = `Saving ${parts.join(" and ")} for ${opts.scopeName}${counts.same ? `; ${counts.same} already match` : ""}. They apply from the next deploy.`;
  return { rows, merged: overLimit ? null : merged, counts, overLimit, summary };
}
