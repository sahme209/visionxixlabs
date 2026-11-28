/**
 * Database migration safety (pure). Reads the SQL of the migrations a release adds and finds the
 * statements that can lose data or lock busy tables, with the safer way to do each. V19 decides the
 * check's outcome from the SQL itself, so a pipeline cannot pass a destructive migration by saying so.
 *
 * Statements are found by splitting on semicolons outside quotes, comments and dollar-quoted bodies.
 * This is a rule-based reader, not a SQL parser: it flags known patterns and never claims a migration
 * is safe beyond them.
 *
 * A destructive statement is allowed only when the file carries an explicit, reasoned marker on the
 * line before it:   -- v19:allow-destructive <why this is safe>
 */
export type Severity = "destructive" | "locking";
export type Dialect = "postgresql" | "mysql";
export interface Finding { file: string; line: number; severity: Severity; rule: string; statement: string; advice: string; allowed: boolean; reason?: string }
export interface MigrationFile { path: string; sql: string }

interface Rule { id: string; severity: Severity; test: RegExp; advice: string; dialects?: Dialect[]; unless?: RegExp }

const RULES: Rule[] = [
  { id: "drop_table", severity: "destructive", test: /^DROP\s+TABLE\b/i, advice: "Stop all reads and writes first, keep a backup, and drop in a later release (expand, then contract)." },
  { id: "drop_column", severity: "destructive", test: /^ALTER\s+TABLE\b[\s\S]*\bDROP\s+(COLUMN\s+)?(?!CONSTRAINT\b|INDEX\b|DEFAULT\b|NOT\s+NULL\b|PRIMARY\b|FOREIGN\b|KEY\b)[\w"`]/i, advice: "Stop using the column in code first, release that, then drop it in a later migration." },
  { id: "truncate", severity: "destructive", test: /^TRUNCATE\b/i, advice: "Truncate removes every row. Copy the data out first or delete in batches with a WHERE clause." },
  { id: "delete_without_where", severity: "destructive", test: /^DELETE\s+FROM\s+[\w."`]+\s*$/i, advice: "Add a WHERE clause, or delete in bounded batches." },
  { id: "update_without_where", severity: "destructive", test: /^UPDATE\s+[\w."`]+\s+SET\b(?![\s\S]*\bWHERE\b)/i, advice: "Add a WHERE clause, or backfill in bounded batches outside the migration." },
  { id: "rename_table_or_column", severity: "destructive", test: /^ALTER\s+TABLE\b[\s\S]*\bRENAME\b/i, advice: "Renames break running code. Add the new name, write to both, switch reads, then remove the old one." },
  { id: "change_column_type", severity: "destructive", test: /^ALTER\s+TABLE\b[\s\S]*\b(ALTER\s+(COLUMN\s+)?[\w"`]+\s+(SET\s+DATA\s+)?TYPE|MODIFY\s+(COLUMN\s+)?)\b/i, advice: "Type changes can rewrite the table and truncate values. Add a new column, backfill, then switch." },
  { id: "drop_schema_or_database", severity: "destructive", test: /^DROP\s+(SCHEMA|DATABASE)\b/i, advice: "Never drop a schema or database in an application migration." },
  { id: "index_without_concurrently", severity: "locking", dialects: ["postgresql"], test: /^CREATE\s+(UNIQUE\s+)?INDEX\b/i, unless: /\bCONCURRENTLY\b/i, advice: "Use CREATE INDEX CONCURRENTLY (outside a transaction) so writes are not blocked while it builds." },
  { id: "drop_index_without_concurrently", severity: "locking", dialects: ["postgresql"], test: /^DROP\s+INDEX\b/i, unless: /\bCONCURRENTLY\b/i, advice: "Use DROP INDEX CONCURRENTLY so writes are not blocked." },
  { id: "add_not_null_column_without_default", severity: "locking", test: /^ALTER\s+TABLE\b[\s\S]*\bADD\s+(COLUMN\s+)?[\w"`]+\s+[\s\S]*\bNOT\s+NULL\b/i, unless: /\bDEFAULT\b/i, advice: "Add the column as nullable (or with a default), backfill, then add NOT NULL." },
  { id: "set_not_null", severity: "locking", dialects: ["postgresql"], test: /^ALTER\s+TABLE\b[\s\S]*\bALTER\s+(COLUMN\s+)?[\w"`]+\s+SET\s+NOT\s+NULL\b/i, advice: "Add a CHECK (col IS NOT NULL) NOT VALID constraint, VALIDATE it, then SET NOT NULL." },
  { id: "constraint_without_not_valid", severity: "locking", dialects: ["postgresql"], test: /^ALTER\s+TABLE\b[\s\S]*\bADD\s+(CONSTRAINT\s+[\w"`]+\s+)?(FOREIGN\s+KEY|CHECK)\b/i, unless: /\bNOT\s+VALID\b/i, advice: "Add the constraint NOT VALID, then VALIDATE CONSTRAINT in a separate step." },
  { id: "lock_table", severity: "locking", test: /^LOCK\s+TABLE\b/i, advice: "Explicit table locks block all traffic; avoid them in migrations." },
];

const MARKER = /^--\s*v19:allow-destructive\s+(\S.{2,200})$/i;

interface Statement { text: string; line: number; allow?: string }

/** Splits SQL into statements with their starting line, honouring quotes, comments and $tag$ bodies. */
export function splitStatements(sql: string): Statement[] {
  const out: Statement[] = [];
  let buf = "", line = 1, startLine = 1, pendingAllow: string | undefined, allow: string | undefined, i = 0;
  const flush = () => {
    const text = buf.replace(/\s+/g, " ").trim();
    if (text) out.push({ text, line: startLine, ...(allow ? { allow } : {}) });
    buf = ""; allow = undefined;
  };
  while (i < sql.length) {
    const c = sql[i], rest = sql.slice(i);
    if (c === "\n") { line++; buf += " "; i++; continue; }
    if (rest.startsWith("--")) {
      const end = sql.indexOf("\n", i), comment = sql.slice(i, end < 0 ? sql.length : end).trim();
      const m = MARKER.exec(comment);
      if (m) pendingAllow = m[1].trim();
      i = end < 0 ? sql.length : end; continue;
    }
    if (rest.startsWith("/*")) {
      const end = sql.indexOf("*/", i + 2), stop = end < 0 ? sql.length : end + 2;
      line += (sql.slice(i, stop).match(/\n/g) ?? []).length; i = stop; buf += " "; continue;
    }
    if (!buf.trim() && /\S/.test(c)) { startLine = line; allow = pendingAllow; pendingAllow = undefined; }
    const dollar = /^\$([A-Za-z_]*)\$/.exec(rest);
    if (c === "'" || c === '"' || c === "`" || dollar) {
      const close = dollar ? dollar[0] : c;
      const end = sql.indexOf(close, i + close.length), stop = end < 0 ? sql.length : end + close.length;
      const chunk = sql.slice(i, stop);
      line += (chunk.match(/\n/g) ?? []).length; buf += chunk.replace(/\n/g, " "); i = stop; continue;
    }
    if (c === ";") { flush(); i++; continue; }
    buf += c; i++;
  }
  flush();
  return out;
}

const ident = (raw: string) => raw.replace(/["`]/g, "").toLowerCase().split(".").pop() ?? "";
/** The table a statement works on, for CREATE TABLE / ALTER TABLE / CREATE INDEX … ON / DROP INDEX. */
function targetTable(text: string): string | null {
  const m = /^CREATE\s+(?:UNLOGGED\s+)?TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?([\w."`]+)/i.exec(text)
    ?? /^ALTER\s+TABLE\s+(?:IF\s+EXISTS\s+)?(?:ONLY\s+)?([\w."`]+)/i.exec(text)
    ?? /^CREATE\s+(?:UNIQUE\s+)?INDEX\b[\s\S]*?\bON\s+(?:ONLY\s+)?([\w."`]+)/i.exec(text);
  return m ? ident(m[1]) : null;
}

export function analyzeMigrations(files: readonly MigrationFile[], dialect: Dialect): Finding[] {
  const findings: Finding[] = [];
  // Tables created by these migrations are empty and unused, so locking them is harmless.
  const created = new Set<string>();
  for (const f of files) {
    for (const s of splitStatements(f.sql)) {
      if (/^CREATE\s+(UNLOGGED\s+)?TABLE\b/i.test(s.text)) { const t = targetTable(s.text); if (t) created.add(t); continue; }
      const table = targetTable(s.text);
      for (const r of RULES) {
        if (r.dialects && !r.dialects.includes(dialect)) continue;
        if (r.severity === "locking" && table && created.has(table)) continue;
        if (!r.test.test(s.text) || (r.unless && r.unless.test(s.text))) continue;
        const allowed = r.severity === "destructive" && !!s.allow;
        findings.push({ file: f.path, line: s.line, severity: r.severity, rule: r.id, statement: s.text.slice(0, 200), advice: r.advice, allowed, ...(allowed ? { reason: s.allow } : {}) });
        break;
      }
    }
  }
  return findings;
}

export type MigrationReason = "destructive_migration" | "locking_migration" | "migrations_missing";

/**
 * The check outcome: destructive statements without an allow marker fail; locking statements fail
 * only when the check is set to block them. CI's own failure or error stays as reported.
 */
export function evaluateMigrationResult(input: { reportedStatus: "passed" | "failed" | "error"; files: readonly MigrationFile[] | null; dialect: Dialect; blockLocking: boolean }): { status: "passed" | "failed" | "error"; reason: MigrationReason | null; findings: Finding[] } {
  if (input.files === null) return { status: input.reportedStatus === "passed" ? "error" : input.reportedStatus, reason: input.reportedStatus === "passed" ? "migrations_missing" : null, findings: [] };
  const findings = analyzeMigrations(input.files, input.dialect);
  if (input.reportedStatus !== "passed") return { status: input.reportedStatus, reason: null, findings };
  if (findings.some((f) => f.severity === "destructive" && !f.allowed)) return { status: "failed", reason: "destructive_migration", findings };
  if (input.blockLocking && findings.some((f) => f.severity === "locking")) return { status: "failed", reason: "locking_migration", findings };
  return { status: "passed", reason: null, findings };
}
