/**
 * Undo check: before anyone approves a release, read the database migrations it brings and say whether
 * "Roll back" would really undo it. Rolling back redeploys the older code; it never reverses a schema change.
 * So a release that drops or renames a column leaves the older code reading something that is gone, one that
 * rewrites rows leaves the data changed, and one that makes a column required can make the older code's
 * writes fail. This kernel reads the SQL text of the migration files in the diff (added lines only) and
 * sorts every statement into one of those outcomes, with the safer way to write it.
 *
 * Migrations written as code (Rails, Django, Alembic, Knex, Sequelize, TypeORM, Laravel, EF Core, Ecto, Go,
 * JDBC, Liquibase) are read by pattern in ./codeMigrations.ts and sorted the same way.
 *
 * Honesty rules: it never runs anything and never claims "safe". A file it cannot read (text GitHub left
 * out, an edited code migration, a form it does not know) is "not checked", and a statement it does not
 * recognise is "unknown"; neither is ever counted as harmless. Postgres and MySQL spellings are covered;
 * other dialects may show as unknown. Pure: no I/O and no clock.
 */

export type UndoKind = "safe" | "tightens" | "rewrites" | "renames" | "destroys" | "unknown";
export type UndoVerdict = "old_code_breaks" | "data_stays_changed" | "old_writes_may_fail" | "unclear" | "not_checked" | "additive";

export interface UndoFinding {
  file: string;
  /** 1-based line in the file's added text where the statement starts. */
  line: number;
  kind: UndoKind;
  /** The statement, whitespace collapsed and clipped. */
  statement: string;
  /** What it touches, as written: table, or table.column. */
  object: string | null;
  /** Plain words: what this means for a roll back. */
  why: string;
  /** The expand-then-contract way to get the same result, when there is one. */
  saferWay: string | null;
}

export interface UndoFile {
  path: string;
  state: "read" | "not_checked";
  /** Why it was not checked, or a warning about a file that was. */
  note: string | null;
  /** How it was read. "pattern": a migration written as code, where V19 recognises the framework's own calls only. */
  readAs?: "sql" | "pattern" | "infra";
  /** The framework a code migration was read as (Rails, Django, ...). */
  framework?: string | null;
  /** An existing migration had lines removed or changed: databases that already ran it will not run the new text. */
  edited: boolean;
  statements: number;
}

export interface UndoReport {
  verdict: UndoVerdict;
  files: UndoFile[];
  /** Everything except "safe" statements, most serious first. */
  findings: UndoFinding[];
  counts: Record<UndoKind, number>;
  /** One sentence for the approver. */
  sentence: string;
}

export interface UndoInputFile {
  path: string;
  /** GitHub's file status: added, modified, removed, renamed. */
  status?: string | null;
  /** Unified diff text as GitHub returns it; null when GitHub left it out. */
  patch: string | null;
}

import { isChangelogPath, readCodeMigration } from "./codeMigrations";
import { isKubernetesPath, isTerraformPath, looksLikeKubernetes, readKubernetesChange, readTerraformChange } from "./infraUndo";

const CODE_EXT = /\.(ts|js|mjs|cjs|rb|py|go|java|kt|cs|php|ex|exs|scala)$/i;
const MIGRATION_DIR = /(^|\/)(migrations?|migrate|db\/migrate|flyway|liquibase|alembic\/versions|schema_migrations)\//i;
const SEVERITY: UndoKind[] = ["destroys", "renames", "rewrites", "tightens", "unknown", "safe"];
const MAX_STATEMENT = 160;

/** True for files that are migrations V19 should look at (SQL it can read, or code migrations it will mark unchecked). */
export function isMigrationPath(path: string): boolean {
  const p = path.toLowerCase();
  if (/(^|\/)(__tests__|tests?|spec|fixtures?|seeds?)\//.test(p)) return false;
  const base = p.split("/").pop() ?? p;
  // EF Core writes a designer file and a model snapshot beside each migration; neither changes the database.
  if (/\.designer\.cs$|modelsnapshot\.cs$/.test(base) || base === "__init__.py") return false;
  if (isChangelogPath(p)) return true;
  if (p.endsWith(".sql")) return MIGRATION_DIR.test(p) || /^v\d+(_\d+)*__.+\.sql$/.test(base) || /^(u|r)\d*__/.test(base) || base === "migration.sql" || base.includes("migrat");
  return MIGRATION_DIR.test(p) && CODE_EXT.test(p);
}

/** The text a migration adds: lines starting with "+" in a unified diff, without the "+++" header. */
export function addedText(patch: string): { text: string; edited: boolean } {
  const out: string[] = []; let edited = false;
  for (const line of patch.split("\n")) {
    if (line.startsWith("+++") || line.startsWith("---")) continue;
    if (line.startsWith("+")) out.push(line.slice(1));
    else if (line.startsWith("-")) edited = true;
  }
  return { text: out.join("\n"), edited };
}

/** Splits SQL into statements with their starting line, ignoring comments and dollar-quoted bodies. */
export function splitStatements(sql: string): Array<{ text: string; line: number }> {
  const out: Array<{ text: string; line: number }> = [];
  let cur = ""; let line = 1; let start = 0; let i = 0;
  let quote: string | null = null; let dollar: string | null = null;
  const push = () => { const t = cur.replace(/\s+/g, " ").trim(); if (t) out.push({ text: t, line: start || line }); cur = ""; start = 0; };
  while (i < sql.length) {
    const ch = sql[i]; const next = sql[i + 1];
    if (ch === "\n") line += 1;
    if (dollar) { if (sql.startsWith(dollar, i)) { cur += dollar; i += dollar.length; dollar = null; continue; } cur += ch === "\n" ? " " : ch; i += 1; continue; }
    if (quote) { cur += ch; if (ch === quote) quote = null; i += 1; continue; }
    if (ch === "-" && next === "-") { while (i < sql.length && sql[i] !== "\n") i += 1; continue; }
    if (ch === "/" && next === "*") { const end = sql.indexOf("*/", i + 2); const chunk = end < 0 ? sql.slice(i) : sql.slice(i, end + 2); line += (chunk.match(/\n/g) ?? []).length; i += chunk.length; continue; }
    if (ch === "$") { const m = /^\$[A-Za-z_]*\$/.exec(sql.slice(i)); if (m) { dollar = m[0]; if (!start) start = line; cur += m[0]; i += m[0].length; continue; } }
    if (ch === "'" || ch === '"' || ch === "`") { quote = ch; if (!start) start = line; cur += ch; i += 1; continue; }
    if (ch === ";") { push(); i += 1; continue; }
    if (!start && !/\s/.test(ch)) start = line;
    cur += ch; i += 1;
  }
  push();
  return out;
}

const unq = (s: string | undefined) => (s ?? "").replace(/["`[\]]/g, "");
const clip = (s: string) => (s.length > MAX_STATEMENT ? `${s.slice(0, MAX_STATEMENT - 1)}…` : s);

/** Splits "a, b (c, d), e" on top-level commas only. */
function topLevelCommas(s: string): string[] {
  const parts: string[] = []; let depth = 0; let cur = ""; let q: string | null = null;
  for (const ch of s) {
    if (q) { cur += ch; if (ch === q) q = null; continue; }
    if (ch === "'" || ch === '"' || ch === "`") { q = ch; cur += ch; continue; }
    if (ch === "(") depth += 1; else if (ch === ")") depth -= 1;
    if (ch === "," && depth === 0) { parts.push(cur.trim()); cur = ""; continue; }
    cur += ch;
  }
  if (cur.trim()) parts.push(cur.trim());
  return parts;
}

export type Classified = { kind: UndoKind; object: string | null; why: string; saferWay: string | null };

function alterAction(table: string, action: string): Classified {
  const a = action.replace(/\s+/g, " ").trim();
  let m: RegExpExecArray | null;
  if ((m = /^DROP\s+(?:COLUMN\s+)?(?:IF\s+EXISTS\s+)?("?[\w.]+"?|`[\w.]+`)(?:\s+(?:CASCADE|RESTRICT))?$/i.exec(a)) && !/^DROP\s+(CONSTRAINT|INDEX|KEY|PRIMARY|FOREIGN|DEFAULT|NOT\s+NULL|CHECK)\b/i.test(a))
    return { kind: "destroys", object: `${table}.${unq(m[1])}`, why: `Drops column ${unq(m[1])} from ${table}. Older code that reads or writes it will fail, and the data in it is gone.`, saferWay: "Stop using the column in one release, then drop it in a later one." };
  if ((m = /^RENAME\s+(?:COLUMN\s+)?("?[\w]+"?|`\w+`)\s+TO\s+("?[\w]+"?|`\w+`)$/i.exec(a)))
    return { kind: "renames", object: `${table}.${unq(m[1])}`, why: `Renames ${table}.${unq(m[1])} to ${unq(m[2])}. Older code still uses the old name.`, saferWay: "Add the new column, write to both, move readers over, then drop the old one later." };
  if ((m = /^RENAME\s+TO\s+("?[\w.]+"?|`[\w.]+`)$/i.exec(a)))
    return { kind: "renames", object: table, why: `Renames table ${table} to ${unq(m[1])}. Older code still uses the old name.`, saferWay: "Create the new table (or a view with the new name), move code over, then remove the old name later." };
  if ((m = /^(?:ALTER|MODIFY)\s+(?:COLUMN\s+)?("?\w+"?|`\w+`)\s+(?:SET\s+DATA\s+)?TYPE\s+/i.exec(a)) || (m = /^MODIFY\s+(?:COLUMN\s+)?("?\w+"?|`\w+`)\s+\w+/i.exec(a)))
    return { kind: "rewrites", object: `${table}.${unq(m[1])}`, why: `Changes the type of ${table}.${unq(m[1])}. Existing values are converted; rolling back the code does not convert them back.`, saferWay: "Add a new column with the new type, copy values across, switch readers, then drop the old column later." };
  if ((m = /^ALTER\s+(?:COLUMN\s+)?("?\w+"?|`\w+`)\s+SET\s+NOT\s+NULL$/i.exec(a)))
    return { kind: "tightens", object: `${table}.${unq(m[1])}`, why: `Makes ${table}.${unq(m[1])} required. Older code that leaves it empty will have its writes refused.`, saferWay: "Ship code that always fills it first; make it required in a later release." };
  if ((m = /^ALTER\s+(?:COLUMN\s+)?("?\w+"?|`\w+`)\s+DROP\s+DEFAULT$/i.exec(a)))
    return { kind: "tightens", object: `${table}.${unq(m[1])}`, why: `Removes the default of ${table}.${unq(m[1])}. Older code that relied on it may write empty values or be refused.`, saferWay: "Ship code that sets the value itself first; remove the default later." };
  if ((m = /^ADD\s+(?:COLUMN\s+)?(?:IF\s+NOT\s+EXISTS\s+)?("?\w+"?|`\w+`)\s+(.*)$/i.exec(a)) && !/^ADD\s+(CONSTRAINT|PRIMARY|FOREIGN|UNIQUE|CHECK|INDEX|KEY)\b/i.test(a)) {
    const col = unq(m[1]); const rest = m[2];
    if (/\bNOT\s+NULL\b/i.test(rest) && !/\bDEFAULT\b/i.test(rest) && !/\b(GENERATED|SERIAL|BIGSERIAL|AUTO_INCREMENT)\b/i.test(rest))
      return { kind: "tightens", object: `${table}.${col}`, why: `Adds required column ${table}.${col} with no default. Older code does not fill it, so its inserts will be refused.`, saferWay: "Add it with a default (or as optional), fill it from code, then make it required later." };
    return { kind: "safe", object: `${table}.${col}`, why: `Adds column ${table}.${col}. Older code ignores it.`, saferWay: null };
  }
  if (/^ADD\s+(CONSTRAINT\s+\S+\s+)?(UNIQUE|CHECK|FOREIGN\s+KEY|PRIMARY\s+KEY|EXCLUDE)\b/i.test(a)) {
    if (/\bNOT\s+VALID\b/i.test(a) && !/\bUNIQUE|PRIMARY\b/i.test(a)) return { kind: "safe", object: table, why: `Adds a rule to ${table} that only checks new rows later.`, saferWay: null };
    return { kind: "tightens", object: table, why: `Adds a rule to ${table}. Older code that writes rows breaking it will be refused.`, saferWay: "Make sure the code already obeys the rule before adding it (Postgres: add it NOT VALID, then VALIDATE later)." };
  }
  if (/^DROP\s+(CONSTRAINT|INDEX|KEY|FOREIGN\s+KEY|CHECK)\b/i.test(a) || /^ALTER\s+(COLUMN\s+)?\S+\s+(DROP\s+NOT\s+NULL|SET\s+DEFAULT\b)/i.test(a) || /^(ENABLE|DISABLE|VALIDATE|OWNER|SET|RESET|CLUSTER|REPLICA|FORCE|NO\s+FORCE)\b/i.test(a) || /^ADD\s+(INDEX|KEY)\b/i.test(a))
    return { kind: "safe", object: table, why: `Loosens or tunes ${table}; older code keeps working.`, saferWay: null };
  return { kind: "unknown", object: table, why: `V19 could not tell what this change to ${table} does. Check it by hand.`, saferWay: null };
}

/** Sorts one SQL statement (or each action of an ALTER TABLE) into what it means for a roll back. */
export function classifyStatement(statement: string): Classified[] {
  const s = statement.replace(/\s+/g, " ").trim();
  let m: RegExpExecArray | null;
  if ((m = /^ALTER\s+TABLE\s+(?:IF\s+EXISTS\s+)?(?:ONLY\s+)?("?[\w.]+"?(?:\."?\w+"?)?|`[\w.]+`)\s+(.*)$/i.exec(s))) {
    const table = unq(m[1]);
    return topLevelCommas(m[2]).map((action) => alterAction(table, action));
  }
  if ((m = /^RENAME\s+TABLE\s+(\S+)\s+TO\s+(\S+)/i.exec(s))) return [{ kind: "renames", object: unq(m[1]), why: `Renames table ${unq(m[1])} to ${unq(m[2])}. Older code still uses the old name.`, saferWay: "Create the new name alongside the old one, move code over, then remove the old name later." }];
  if ((m = /^DROP\s+TABLE\s+(?:IF\s+EXISTS\s+)?(.+)$/i.exec(s))) {
    const names = m[1].replace(/\s+(CASCADE|RESTRICT)\s*$/i, "").split(",").map((x) => unq(x.trim())).filter(Boolean);
    return [{ kind: "destroys", object: names.join(", "), why: `Drops table ${names.join(", ")} and every row in it. Older code that uses it will fail.`, saferWay: "Stop using the table in one release, keep a copy, then drop it in a later one." }];
  }
  if ((m = /^TRUNCATE\s+(?:TABLE\s+)?(\S+)/i.exec(s))) return [{ kind: "destroys", object: unq(m[1]), why: `Empties ${unq(m[1])}. Rolling back the code does not bring the rows back.`, saferWay: "Copy the rows somewhere first if they could be needed again." }];
  if ((m = /^DELETE\s+FROM\s+(\S+)/i.exec(s))) return [{ kind: "destroys", object: unq(m[1]), why: `Deletes rows from ${unq(m[1])}${/\bWHERE\b/i.test(s) ? "" : " (all of them: there is no WHERE)"}. Rolling back the code does not bring them back.`, saferWay: "Keep the rows in a backup table until the release has proven itself." }];
  if ((m = /^UPDATE\s+(\S+)/i.exec(s))) return [{ kind: "rewrites", object: unq(m[1]), why: `Rewrites rows in ${unq(m[1])}. Rolling back the code leaves them as changed.`, saferWay: "Write the new values to a new column, keep the old ones until the release has proven itself." }];
  if ((m = /^DROP\s+(VIEW|MATERIALIZED\s+VIEW|FUNCTION|PROCEDURE|TRIGGER|TYPE|SCHEMA|SEQUENCE)\s+(?:IF\s+EXISTS\s+)?(\S+)/i.exec(s))) {
    const what = m[1].toLowerCase(); const name = unq(m[2]);
    return [{ kind: "destroys", object: name, why: `Drops ${what} ${name}${what === "schema" || what === "sequence" ? ", with what is in it" : ""}. Older code that uses it will fail.`, saferWay: "Stop using it in one release, then drop it in a later one." }];
  }
  if ((m = /^ALTER\s+TYPE\s+(\S+)\s+RENAME\s+(?:VALUE\s+)?/i.exec(s))) return [{ kind: "renames", object: unq(m[1]), why: `Renames part of type ${unq(m[1])}. Older code still uses the old name.`, saferWay: "Add the new value first, move code over, remove the old value later." }];
  if ((m = /^ALTER\s+INDEX\s+(\S+)\s+RENAME/i.exec(s))) return [{ kind: "safe", object: unq(m[1]), why: "Renames an index; code does not use index names.", saferWay: null }];
  if ((m = /^CREATE\s+UNIQUE\s+INDEX\s+(?:CONCURRENTLY\s+)?(?:IF\s+NOT\s+EXISTS\s+)?(\S+)\s+ON\s+(?:ONLY\s+)?(\S+)/i.exec(s))) return [{ kind: "tightens", object: unq(m[2].replace(/\(.*$/, "")), why: `Adds a uniqueness rule (${unq(m[1])}) to ${unq(m[2].replace(/\(.*$/, ""))}. Older code that writes duplicates will be refused.`, saferWay: "Make sure the code already prevents duplicates before adding the rule." }];
  if ((m = /^CREATE\s+OR\s+REPLACE\s+(VIEW|FUNCTION|PROCEDURE|TRIGGER)\s+(\S+)/i.exec(s))) return [{ kind: "unknown", object: unq(m[2].replace(/\(.*$/, "")), why: `Replaces ${m[1].toLowerCase()} ${unq(m[2].replace(/\(.*$/, ""))}. Rolling back the code keeps the new version; whether older code works with it is not known.`, saferWay: "Create the new version under a new name and switch code to it; drop the old one later." }];
  if (/^(CREATE|COMMENT|GRANT|REVOKE|ANALYZE|VACUUM|REINDEX|SET|RESET|BEGIN|COMMIT|START\s+TRANSACTION|SELECT|INSERT|REFRESH|DO|USE|LOCK)\b/i.test(s) || /^ALTER\s+TYPE\s+\S+\s+ADD\s+VALUE\b/i.test(s) || /^DROP\s+INDEX\b/i.test(s) || /^ALTER\s+(SEQUENCE|DEFAULT\s+PRIVILEGES|EXTENSION)\b/i.test(s))
    return [{ kind: "safe", object: null, why: "Adds something new or tunes the database; older code keeps working.", saferWay: null }];
  return [{ kind: "unknown", object: null, why: "V19 could not tell what this statement does. Check it by hand.", saferWay: null }];
}

/** SQL found inside a code migration's plain strings, statement by statement. */
function sqlReader(sql: string): Array<Classified & { statement: string; line: number }> {
  return splitStatements(sql).flatMap((st) => classifyStatement(st.text).map((c) => ({ ...c, statement: clip(st.text), line: st.line })));
}

const short = (sha: string | null | undefined) => (sha ? sha.slice(0, 7) : "the live commit");
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** Reads the migration files in a diff and says whether rolling back to `base` would really undo the release. Null when the diff has no migrations. */
export function checkUndo(input: { files: UndoInputFile[]; base: string | null }): UndoReport | null {
  const migrations = input.files.filter((f) => isMigrationPath(f.path) && f.status !== "removed");
  const files: UndoFile[] = []; const all: UndoFinding[] = [];
  // Infrastructure a roll back can't put back (./infraUndo.ts): listed only when something is removed or unread.
  for (const f of input.files) {
    const tf = isTerraformPath(f.path);
    const k8s = !tf && isKubernetesPath(f.path) && (f.patch == null ? f.status === "removed" : looksLikeKubernetes(f.patch));
    if (!tf && !k8s) continue;
    const tool = tf ? "Terraform" : "Kubernetes";
    if (f.patch == null) {
      if (f.status === "removed" || tf) files.push({ path: f.path, state: "not_checked", readAs: "infra", framework: tool, note: `GitHub did not include this ${tool} file's text, so V19 could not see what it removes.`, edited: false, statements: 0 });
      continue;
    }
    const read = tf ? readTerraformChange(f.patch) : readKubernetesChange(f.patch, f.status === "removed");
    if (read.state === "not_checked") { files.push({ path: f.path, state: "not_checked", readAs: "infra", framework: tool, note: read.note, edited: false, statements: 0 }); continue; }
    if (!read.ops.length) continue;
    for (const op of read.ops) all.push({ file: f.path, line: op.line, kind: op.kind, statement: op.statement, object: op.object, why: op.why, saferWay: op.saferWay });
    files.push({ path: f.path, state: "read", readAs: "infra", framework: tool, note: read.note, edited: false, statements: read.ops.length });
  }
  if (!migrations.length && !files.length) return null;
  for (const f of migrations) {
    if (f.patch === null || f.patch === undefined) { files.push({ path: f.path, state: "not_checked", note: "GitHub did not include this file's text (it may be too large), so V19 could not read it.", edited: false, statements: 0 }); continue; }
    const { text, edited } = addedText(f.patch);
    const isEdit = edited && f.status !== "added";
    if (!f.path.toLowerCase().endsWith(".sql")) {
      // A migration written as code. Only a file the release adds whole is read: in an edited file V19 sees
      // loose lines and cannot tell the way up from the way down.
      if (isEdit) { files.push({ path: f.path, state: "not_checked", note: "An existing migration written as code was changed. V19 sees only the changed lines, so it can't tell what the migration does now. Databases that already ran it will not run the new text.", edited: true, statements: 0 }); continue; }
      const read = readCodeMigration(f.path, text, sqlReader);
      if (!read.framework || !read.ops.length) { files.push({ path: f.path, state: "not_checked", note: read.framework ? `V19 read this as a ${read.framework} migration and recognised no schema change in it. Check it by hand.` : "A migration in a form V19 does not read. Check it by hand.", edited: false, statements: 0, framework: read.framework }); continue; }
      for (const op of read.ops) all.push({ file: f.path, line: op.line, kind: op.kind, statement: op.statement, object: op.object, why: op.why, saferWay: op.saferWay });
      files.push({ path: f.path, state: "read", readAs: "pattern", framework: read.framework, note: `Read by pattern as a ${read.framework} migration: V19 recognises the framework's own calls. Helpers, loops and conditions are not followed.`, edited: false, statements: read.ops.length });
      continue;
    }
    const statements = splitStatements(text);
    let count = 0;
    for (const st of statements) for (const c of classifyStatement(st.text)) { count += 1; all.push({ file: f.path, line: st.line, kind: c.kind, statement: clip(st.text), object: c.object, why: c.why, saferWay: c.saferWay }); }
    files.push({ path: f.path, state: "read", readAs: "sql", note: isEdit ? "An existing migration was changed. Databases that already ran it will not run the new text, so environments can end up different." : null, edited: isEdit, statements: count });
  }
  const counts = { safe: 0, tightens: 0, rewrites: 0, renames: 0, destroys: 0, unknown: 0 } as Record<UndoKind, number>;
  for (const f of all) counts[f.kind] += 1;
  const findings = all.filter((f) => f.kind !== "safe").sort((a, b) => SEVERITY.indexOf(a.kind) - SEVERITY.indexOf(b.kind));
  const unread = files.filter((f) => f.state === "not_checked").length;
  const edited = files.some((f) => f.edited);
  const byPattern = files.some((f) => f.readAs === "pattern");
  const infra = files.some((f) => f.readAs === "infra" && f.state === "read");
  const base = short(input.base);
  const first = findings[0];
  let verdict: UndoVerdict; let sentence: string;
  if (counts.destroys + counts.renames > 0) {
    verdict = "old_code_breaks";
    sentence = `Roll back to ${base} will not undo this: ${lower(first.why)}${counts.destroys + counts.renames > 1 ? ` ${plural(counts.destroys + counts.renames - 1, "more change")} like it.` : ""}`;
  } else if (counts.rewrites > 0) {
    verdict = "data_stays_changed";
    sentence = `Rolling back to ${base} brings back the code, not the data: ${lower(first.why)}`;
  } else if (counts.tightens > 0) {
    verdict = "old_writes_may_fail";
    sentence = `After a roll back to ${base}, some of its writes may be refused: ${lower(first.why)}`;
  } else if (counts.unknown > 0 || unread > 0) {
    verdict = counts.safe > 0 || counts.unknown > 0 ? "unclear" : "not_checked";
    sentence = `V19 could not read ${[counts.unknown ? plural(counts.unknown, "statement") : null, unread ? plural(unread, files.some((f) => f.readAs === "infra" && f.state === "not_checked") ? "file" : "migration file") : null].filter(Boolean).join(" and ")}${counts.safe ? `; the rest only add things` : ""}. Check ${counts.unknown + unread === 1 ? "it" : "them"} by hand before relying on Roll back.`;
  } else {
    verdict = "additive";
    sentence = `The migrations only add things (${plural(counts.safe, "statement")}), so ${base} should still run against the new schema. V19 read the ${byPattern ? "migrations" : "SQL"}; it did not run ${byPattern ? "them" : "it"}.`;
  }
  if (infra) sentence += " Infrastructure is read from the Terraform and Kubernetes text only; V19 does not run a plan.";
  if (byPattern) sentence += " Migrations written as code are read by pattern, so anything built in helper code is not seen.";
  if (verdict !== "unclear" && verdict !== "not_checked" && (counts.unknown > 0 || unread > 0)) sentence += ` V19 could not read ${plural(counts.unknown + unread, "part")}; check by hand.`;
  if (edited) sentence += " An already-applied migration was edited too.";
  return { verdict, files, findings, counts, sentence };
}

function lower(text: string): string {
  return text.length ? text[0].toLowerCase() + text.slice(1) : text;
}

export const UNDO_VERDICT_LABEL: Record<UndoVerdict, string> = {
  old_code_breaks: "Roll back won't undo it",
  data_stays_changed: "Roll back keeps data changed",
  old_writes_may_fail: "Roll back: writes may fail",
  unclear: "Roll back: partly checked",
  not_checked: "Roll back: not checked",
  additive: "Roll back should work",
};

export const UNDO_KIND_LABEL: Record<UndoKind, string> = {
  destroys: "Removes", renames: "Renames", rewrites: "Rewrites data", tightens: "Tightens a rule", unknown: "Not recognised", safe: "Adds",
};
