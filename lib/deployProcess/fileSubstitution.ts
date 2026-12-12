/**
 * File substitution: a process step that fills configuration files in the checked-out repository before
 * later steps use them. Pure, no runtime imports.
 *
 * Formats:
 * - tokens: every #{NAME} (and #{vars.NAME}, #{secret.name}) in the file is replaced. Works for any text
 *   file: YAML, XML, .ini, templates.
 * - json: a leaf whose path, upper-cased and joined with "__" (Logging.LogLevel.Default → LOGGING__LOGLEVEL__DEFAULT),
 *   names a variable gets that variable's value; types are kept where the value parses as one.
 * - dotenv: a KEY=value line whose KEY names a variable gets that variable's value.
 *
 * Only names the step can see count: the process variables in scope for it, the workspace's variables, and
 * the secrets the step names. Nothing else from the runner's environment (PATH, …) is ever written into a
 * file. By default a token left unfilled fails the step and is named (never its value): a half-filled config
 * file is worse than none. Values are never printed; the log names files and counts only.
 */

export const SUBSTITUTION_FORMATS = ["tokens", "json", "dotenv"] as const;
export type SubstitutionFormat = (typeof SUBSTITUTION_FORMATS)[number];

export const SUBSTITUTION_LIMITS = { paths: 20, pathChars: 200, secrets: 20 } as const;

export interface FileSubstitution {
  /** Paths relative to the repository root; `*` matches within one folder level, `**` across levels. */
  paths: string[];
  format: SubstitutionFormat;
  /** Fail when a token or a listed path is left unfilled (default true). */
  strict: boolean;
  /** V19 Secrets the files may read as #{secret.<name>}. */
  secrets: string[];
}

const SECRET_NAME = /^[a-z0-9][a-z0-9._-]{0,62}$/;
const PATH_CHARS = /^[A-Za-z0-9._\-/*]+$/;

export function validateSubstitution(f: unknown): string[] {
  const out: string[] = [];
  const s = f as FileSubstitution | undefined;
  if (!s || typeof s !== "object") return ["The step needs the files to fill."];
  if (!SUBSTITUTION_FORMATS.includes(s.format)) out.push("Choose how the files are filled: tokens, JSON or .env.");
  if (!Array.isArray(s.paths) || !s.paths.length) out.push("Name at least one file.");
  else {
    if (s.paths.length > SUBSTITUTION_LIMITS.paths) out.push(`At most ${SUBSTITUTION_LIMITS.paths} files or patterns.`);
    for (const p of s.paths) {
      if (typeof p !== "string" || !p || p.length > SUBSTITUTION_LIMITS.pathChars || !PATH_CHARS.test(p)) out.push(`"${String(p)}" isn't a file path: letters, digits, . _ - / and *.`);
      else if (p.startsWith("/") || p.split("/").some((part) => part === ".." || part === "." || part === "")) out.push(`"${p}" must stay inside the repository (no leading /, no .. or empty folders).`);
      else if (p.split("/").some((part) => part.includes("**") && part !== "**")) out.push(`"${p}": ** stands for a whole folder level.`);
      else if (s.format === "json" && !/\.json$|\*$/.test(p)) out.push(`"${p}" isn't a .json file; use tokens for other files.`);
    }
  }
  if (typeof s.strict !== "boolean") out.push("Choose whether an unfilled token fails the step.");
  if (!Array.isArray(s.secrets) || s.secrets.length > SUBSTITUTION_LIMITS.secrets || s.secrets.some((x) => typeof x !== "string" || !SECRET_NAME.test(x))) out.push(`Secrets are V19 Secrets names, at most ${SUBSTITUTION_LIMITS.secrets}.`);
  return out;
}

export function substitutionSentence(s: FileSubstitution): string {
  const how = s.format === "tokens" ? "#{NAME} tokens" : s.format === "json" ? "JSON settings named like their variables" : ".env lines named like their variables";
  return `Fills ${how} in ${s.paths.join(", ")}${s.strict ? "; fails if anything is left unfilled" : ""}.`;
}

/**
 * The node program the runner runs (written to a file with a quoted here-document, so no shell escaping).
 * It reads its configuration from environment variables set just before it: V19_SUB_PATHS (newline-separated),
 * V19_SUB_FORMAT, V19_SUB_STRICT, V19_SUB_NAMES (space-separated variable names it may use) and V19_SUB_SECRETS
 * ("name=ENVNAME" pairs).
 */
export const SUBSTITUTION_JS = String.raw`const fs = require("fs");
const E = process.env;
const pats = (E.V19_SUB_PATHS || "").split("\n").filter(Boolean);
const fmt = E.V19_SUB_FORMAT;
const strict = E.V19_SUB_STRICT === "1";
const names = new Set((E.V19_SUB_NAMES || "").split(" ").filter(Boolean));
const sec = {};
for (const p of (E.V19_SUB_SECRETS || "").split(" ").filter(Boolean)) { const i = p.indexOf("="); sec[p.slice(0, i)] = p.slice(i + 1); }
const val = (n) => (names.has(n) && E[n] !== undefined ? E[n] : undefined);
const esc = (p) => p.replace(/[.+^$\{}()|[\]\\]/g, "\\$&").replace(/\*/g, "[^/]*");
const rx = (g) => {
  const parts = g.split("/");
  let s = "";
  parts.forEach((p, i) => {
    const last = i === parts.length - 1;
    if (p === "**") s += last ? ".*" : "(?:[^/]+/)*";
    else s += esc(p) + (last ? "" : "/");
  });
  return new RegExp("^" + s + "$");
};
const walk = (d, acc) => {
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    if (e.name === ".git" || e.name === "node_modules") continue;
    const p = d === "." ? e.name : d + "/" + e.name;
    if (e.isSymbolicLink()) continue;
    if (e.isDirectory()) walk(p, acc); else if (e.isFile()) acc.push(p);
  }
  return acc;
};
let all = null;
const files = [];
let bad = 0;
for (const p of pats) {
  let hit = [];
  if (!p.includes("*")) { if (fs.existsSync(p) && fs.lstatSync(p).isFile()) hit = [p]; }
  else { all = all || walk(".", []); const r = rx(p); hit = all.filter((f) => r.test(f)); }
  if (!hit.length) { console.log("V19 file substitution: nothing matches " + p); if (strict) bad++; }
  for (const f of hit) if (!files.includes(f)) files.push(f);
}
const left = new Set();
let total = 0;
for (const f of files) {
  let t = fs.readFileSync(f, "utf8");
  let n = 0;
  if (fmt === "tokens") {
    t = t.replace(/#\{\s*([^}]+?)\s*\}/g, (w, i) => {
      let v;
      if (i.startsWith("secret.")) { const k = sec[i.slice(7).toLowerCase()]; v = k ? E[k] : undefined; }
      else v = val(i.startsWith("vars.") ? i.slice(5) : i);
      if (v === undefined) { left.add(f + ": " + i); return w; }
      n++;
      return v;
    });
  } else if (fmt === "dotenv") {
    t = t.split("\n").map((l) => {
      const m = /^(\s*(?:export\s+)?)([A-Za-z_][A-Za-z0-9_]*)(\s*=\s*)(.*)$/.exec(l);
      if (!m) return l;
      const v = val(m[2].toUpperCase());
      if (v === undefined) return l;
      n++;
      return m[1] + m[2] + m[3] + (/[\s#"'$]/.test(v) ? JSON.stringify(v) : v);
    }).join("\n");
  } else if (fmt === "json") {
    let j;
    try { j = JSON.parse(t); } catch { console.log("V19 file substitution: " + f + " is not valid JSON"); bad++; continue; }
    const go = (o, pre) => {
      for (const k of Object.keys(o)) {
        const key = (pre ? pre + "__" : "") + k.replace(/[^A-Za-z0-9]/g, "_").toUpperCase();
        const c = o[k];
        if (c && typeof c === "object") { go(c, key); continue; }
        const v = val(key);
        if (v === undefined) continue;
        n++;
        if (typeof c === "number" && v.trim() !== "" && !isNaN(Number(v))) o[k] = Number(v);
        else if (typeof c === "boolean" && (v === "true" || v === "false")) o[k] = v === "true";
        else o[k] = v;
      }
    };
    go(j, "");
    t = JSON.stringify(j, null, 2) + "\n";
  }
  fs.writeFileSync(f, t);
  total += n;
  console.log("V19 file substitution: " + f + ", " + n + " value" + (n === 1 ? "" : "s") + " filled");
}
if (left.size) { console.log("V19 file substitution: left unfilled: " + [...left].sort().join(", ")); if (strict) bad++; }
console.log("V19 file substitution: " + files.length + " file" + (files.length === 1 ? "" : "s") + ", " + total + " value" + (total === 1 ? "" : "s") + " filled");
process.exit(bad ? 1 : 0);
`;
