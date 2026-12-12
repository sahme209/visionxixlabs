/**
 * Undo check, migrations written as code: Rails, Ecto, Django, Alembic, Knex/Kysely, Sequelize, TypeORM, Laravel,
 * EF Core, Go and JDBC migrations that run SQL text, and Liquibase XML/YAML changelogs. Most teams never write a
 * .sql migration by hand, so reading SQL only left their releases "not checked".
 *
 * How it reads: by pattern. It looks for the framework's own calls (remove_column, op.drop_column, RemoveField,
 * queryRunner.query("ALTER ..."), <dropColumn/>) in the part of the file that runs on the way up (`up`, `upgrade`,
 * `change`; the `down` part and <rollback> blocks are left out), and hands SQL it finds inside plain strings to the
 * SQL reader. It never runs anything.
 *
 * Honesty rules: helpers, loops and conditions are not followed, so a file read this way is always marked
 * "read by pattern" and never called fully understood. SQL built when the migration runs (interpolated or joined
 * strings, variables) is "unknown". A file with no call V19 recognises is "not checked", never harmless.
 * Pure: no I/O and no clock.
 */
import type { Classified } from "./undoKernel";

export interface CodeOp extends Classified { line: number; statement: string }
export interface CodeMigrationRead {
  /** The framework V19 read it as; null when the file type is not one it reads. */
  framework: string | null;
  ops: CodeOp[];
}

type SqlReader = (sql: string) => Array<Classified & { statement: string; line: number }>;

// ── wording, the same sentences the SQL reader uses ────────────────────────────────────────────────────────────────
const LATER = "Stop using the column in one release, then drop it in a later one.";
const dropsColumn = (t: string, c: string): Classified => ({ kind: "destroys", object: `${t}.${c}`, why: `Drops column ${c} from ${t}. Older code that reads or writes it will fail, and the data in it is gone.`, saferWay: LATER });
const dropsTable = (t: string): Classified => ({ kind: "destroys", object: t, why: `Drops table ${t} and every row in it. Older code that uses it will fail.`, saferWay: "Stop using the table in one release, keep a copy, then drop it in a later one." });
const renamesColumn = (t: string, a: string, b: string): Classified => ({ kind: "renames", object: `${t}.${a}`, why: `Renames ${t}.${a} to ${b}. Older code still uses the old name.`, saferWay: "Add the new column, write to both, move readers over, then drop the old one later." });
const renamesTable = (a: string, b: string): Classified => ({ kind: "renames", object: a, why: `Renames table ${a} to ${b}. Older code still uses the old name.`, saferWay: "Create the new table (or a view with the new name), move code over, then remove the old name later." });
const changesType = (t: string, c: string): Classified => ({ kind: "rewrites", object: `${t}.${c}`, why: `Changes the type of ${t}.${c}. Existing values are converted; rolling back the code does not convert them back.`, saferWay: "Add a new column with the new type, copy values across, switch readers, then drop the old column later." });
const changesColumn = (t: string, c: string): Classified => ({ kind: "unknown", object: `${t}.${c}`, why: `Changes ${t}.${c}. V19 can't tell from the call whether its type or a rule changed, so whether older code still works with it is not known.`, saferWay: null });
const makesRequired = (t: string, c: string): Classified => ({ kind: "tightens", object: `${t}.${c}`, why: `Makes ${t}.${c} required. Older code that leaves it empty will have its writes refused.`, saferWay: "Ship code that always fills it first; make it required in a later release." });
const addsRequired = (t: string, c: string, extra = ""): Classified => ({ kind: "tightens", object: `${t}.${c}`, why: `Adds required column ${t}.${c} with no default${extra}. Older code does not fill it, so its inserts will be refused.`, saferWay: "Add it with a default (or as optional), fill it from code, then make it required later." });
const addsColumn = (t: string, c: string): Classified => ({ kind: "safe", object: `${t}.${c}`, why: `Adds column ${t}.${c}. Older code ignores it.`, saferWay: null });
const addsRule = (t: string): Classified => ({ kind: "tightens", object: t, why: `Adds a rule to ${t}. Older code that writes rows breaking it will be refused.`, saferWay: "Make sure the code already obeys the rule before adding it." });
const dropsDefault = (t: string, c: string): Classified => ({ kind: "tightens", object: `${t}.${c}`, why: `Removes the default of ${t}.${c}. Older code that relied on it may write empty values or be refused.`, saferWay: "Ship code that sets the value itself first; remove the default later." });
const harmless = (object: string | null = null): Classified => ({ kind: "safe", object, why: "Adds something new or loosens a rule; older code keeps working.", saferWay: null });
const deletesRows = (t: string | null): Classified => ({ kind: "destroys", object: t, why: `Deletes rows${t ? ` from ${t}` : ""}. Rolling back the code does not bring them back.`, saferWay: "Keep the rows in a backup table until the release has proven itself." });
const rewritesRows = (t: string | null): Classified => ({ kind: "rewrites", object: t, why: `Rewrites rows${t ? ` in ${t}` : ""}. Rolling back the code leaves them as changed.`, saferWay: "Write the new values to a new column, keep the old ones until the release has proven itself." });
const runsCode = (what: string): Classified => ({ kind: "unknown", object: null, why: `${what} V19 does not read it; rolling back the code does not undo what it changed.`, saferWay: null });
const DYNAMIC_SQL: Classified = { kind: "unknown", object: null, why: "Runs SQL that is put together when the migration runs, so V19 could not read it. Check it by hand.", saferWay: null };

// ── text helpers ───────────────────────────────────────────────────────────────────────────────────────────────────
const lineAt = (text: string, index: number) => { let n = 1; for (let i = 0; i < index && i < text.length; i++) if (text.charCodeAt(i) === 10) n += 1; return n; };
const clip = (s: string) => { const t = s.replace(/\s+/g, " ").trim(); return t.length > 160 ? `${t.slice(0, 159)}…` : t; };
/** Replaces a range with spaces, keeping line breaks, so line numbers stay true. */
const blank = (text: string, from: number, to: number) => text.slice(0, from) + text.slice(from, to).replace(/[^\n]/g, " ") + text.slice(to);

/** The arguments of the call that starts at `index`: inside the brackets when there are any, else the rest of the line (and lines continued with a comma). */
export function callArgs(text: string, index: number): string {
  let i = index; while (i < text.length && (text[i] === " " || text[i] === "\t")) i += 1;
  const open = text[i];
  if (open === "(" || open === "<") {
    // "<" covers generic calls like AddColumn<string>( ... ): skip to the bracket.
    if (open === "<") { const p = text.indexOf("(", i); if (p < 0 || p - i > 80) return ""; i = p; }
    let depth = 0; let q: string | null = null;
    for (let j = i; j < text.length && j - i < 4000; j++) {
      const ch = text[j];
      if (q) { if (ch === "\\") { j += 1; continue; } if (ch === q) q = null; continue; }
      if (ch === "'" || ch === '"' || ch === "`") { q = ch; continue; }
      if (ch === "(") depth += 1; else if (ch === ")") { depth -= 1; if (depth === 0) return text.slice(i + 1, j); }
    }
    return text.slice(i + 1, i + 4000);
  }
  let end = text.indexOf("\n", i); if (end < 0) end = text.length;
  while (/,\s*$/.test(text.slice(i, end)) && end < text.length && end - i < 2000) { const next = text.indexOf("\n", end + 1); end = next < 0 ? text.length : next; }
  return text.slice(i, end);
}

/** Plain names written as 'x', "x", `x` or :x, in order. */
export function names(args: string): string[] {
  const out: string[] = []; const re = /(?:(["'`])([\w.$-]+)\1)|(?:(?<![\w:]):([A-Za-z_]\w*)\b(?!\s*=>))/g; let m: RegExpExecArray | null;
  while ((m = re.exec(args))) out.push(m[2] ?? m[3]);
  return out;
}
const kw = (args: string, key: string) => new RegExp(`\\b${key}\\s*[:=]\\s*["']([\\w.$-]+)["']`).exec(args)?.[1] ?? null;


/** The SQL text a call runs, when it is one plain string. `dynamic` when it is built at run time or is not a literal. */
export function sqlLiteral(text: string, index: number): { sql: string | null; dynamic: boolean } {
  const lineEnd = text.indexOf("\n", index) < 0 ? text.length : text.indexOf("\n", index);
  const here = /<<[~-]?(["']?)([A-Z_][A-Z0-9_]*)\1/.exec(text.slice(index, lineEnd));
  if (here) {
    const body = text.slice(lineEnd + 1); const end = new RegExp(`^[ \\t]*${here[2]}[ \\t]*$`, "m").exec(body);
    const sql = end ? body.slice(0, end.index) : body.slice(0, 4000);
    return { sql, dynamic: here[1] !== "'" && /#\{/.test(sql) };
  }
  const args = callArgs(text, index);
  const m = /("""|'''|"|'|`)/.exec(args);
  if (!m) return { sql: null, dynamic: true };
  const quote = m[1]; const start = m.index + quote.length; let end = -1;
  for (let j = start; j < args.length; j++) { if (args[j] === "\\" && quote.length === 1) { j += 1; continue; } if (args.startsWith(quote, j)) { end = j; break; } }
  if (end < 0) return { sql: null, dynamic: true };
  const raw = args.slice(start, end);
  const before = args.slice(Math.max(0, m.index - 2), m.index); const after = args.slice(end + quote.length).trimStart();
  const dynamic = /[fF]$|\$@?$|@\$$/.test(before) && /\{/.test(raw) || (quote === "`" && /\$\{/.test(raw)) || (quote === '"' && /#\{/.test(raw)) || /^(\+|%|\.format\b|\.concat\b|\.\.)/.test(after) || /\b(sprintf|String\.format|fmt\.Sprintf)\s*\($/.test(args.slice(0, m.index).trimEnd() + "(") && /%[sdv]/.test(raw);
  return { sql: raw.replace(/\\(["'`])/g, "$1").replace(/\\n/g, "\n").replace(/\\t/g, " "), dynamic };
}

/** Keeps the part of a migration that runs on the way up; the way down is blanked. */
export function upOnly(text: string, up: RegExp, down: RegExp): string {
  const u = up.exec(text); const d = down.exec(text);
  if (!d) return text;
  if (!u) return blank(text, d.index, text.length);
  return u.index < d.index ? blank(text, d.index, text.length) : blank(text, d.index, u.index);
}

const stripLineComments = (text: string, marker: RegExp) => text.split("\n").map((l) => (marker.test(l) ? "" : l)).join("\n");

// ── the rule engine ────────────────────────────────────────────────────────────────────────────────────────────────
interface Ctx { text: string; index: number; args: string; n: string[]; m: RegExpExecArray; table: string | null; creating: boolean }
type Result = Classified | Classified[] | "sql" | null;
interface Rule { re: RegExp; make: (c: Ctx) => Result }
interface Dialect { framework: string; rules: Rule[]; /** Calls that open a block naming a table: [pattern, creates the table]. */ blocks?: Array<[RegExp, boolean]> }

function run(text: string, dialect: Dialect, sql: SqlReader): CodeOp[] {
  const openers: Array<{ index: number; table: string; creating: boolean }> = [];
  for (const [re, creating] of dialect.blocks ?? []) {
    const g = new RegExp(re.source, re.flags.includes("g") ? re.flags : `${re.flags}g`); let m: RegExpExecArray | null;
    while ((m = g.exec(text))) { const t = names(callArgs(text, m.index + m[0].length))[0] ?? names(text.slice(m.index, m.index + m[0].length + 120))[0]; if (t) openers.push({ index: m.index, table: t, creating }); }
  }
  openers.sort((a, b) => a.index - b.index);
  const found: Array<CodeOp & { at: number }> = [];
  for (const rule of dialect.rules) {
    const g = new RegExp(rule.re.source, rule.re.flags.includes("g") ? rule.re.flags : `${rule.re.flags}g`); let m: RegExpExecArray | null;
    while ((m = g.exec(text))) {
      const after = m.index + m[0].length; const args = callArgs(text, after);
      let opener: (typeof openers)[number] | null = null; for (const o of openers) if (o.index <= m.index) opener = o;
      const result = rule.make({ text, index: after, args, n: names(args), m, table: opener?.table ?? null, creating: opener?.creating ?? false });
      if (!result) continue;
      const line = lineAt(text, m.index); const statement = clip(text.slice(m.index, Math.min(text.length, after + Math.min(args.length, 140) + 1)));
      if (result === "sql") {
        const lit = sqlLiteral(text, after);
        if (lit.dynamic || lit.sql === null) { found.push({ ...DYNAMIC_SQL, line, statement, at: m.index }); continue; }
        const read = sql(lit.sql);
        if (!read.length) continue;
        for (const r of read) found.push({ kind: r.kind, object: r.object, why: r.why, saferWay: r.saferWay, line: line + r.line - 1, statement: r.statement, at: m.index });
        continue;
      }
      for (const r of Array.isArray(result) ? result : [result]) found.push({ ...r, line, statement, at: m.index });
    }
  }
  return found.sort((a, b) => a.at - b.at).map((f) => { const { at, ...op } = f; void at; return op; });
}

const T = (c: Ctx, i = 0) => c.n[i] ?? "a table";
const requiredNoDefault = (args: string, required: RegExp, fallback: RegExp) => required.test(args) && !fallback.test(args);

// ── Rails ──────────────────────────────────────────────────────────────────────────────────────────────────────────
const RAILS: Dialect = {
  framework: "Rails",
  blocks: [[/\bchange_table\b/, false], [/\bcreate_table\b/, true]],
  rules: [
    { re: /\bremove_columns?\b/, make: (c) => c.n.length >= 2 ? c.n.slice(1).filter((x) => !/^(string|integer|bigint|boolean|text|datetime|date|decimal|float|json|jsonb|uuid|binary|time|timestamp)$/.test(x)).map((col) => dropsColumn(c.n[0], col)) : null },
    { re: /\bdrop_(?:join_)?table\b/, make: (c) => dropsTable(c.m[0].includes("join") ? `the join table of ${c.n.slice(0, 2).join(" and ") || "two tables"}` : T(c)) },
    { re: /\brename_column\b/, make: (c) => c.n.length >= 3 ? renamesColumn(c.n[0], c.n[1], c.n[2]) : null },
    { re: /\brename_table\b/, make: (c) => c.n.length >= 2 ? renamesTable(c.n[0], c.n[1]) : null },
    { re: /\bchange_column_null\b/, make: (c) => c.n.length >= 2 ? (/,\s*false\b/.test(c.args) ? makesRequired(c.n[0], c.n[1]) : harmless(`${c.n[0]}.${c.n[1]}`)) : null },
    { re: /\bchange_column_default\b/, make: (c) => c.n.length >= 2 ? (/(,\s*nil\b|to:\s*nil\b)/.test(c.args) ? dropsDefault(c.n[0], c.n[1]) : harmless(`${c.n[0]}.${c.n[1]}`)) : null },
    { re: /\bchange_column\b(?!_)/, make: (c) => c.n.length >= 2 ? changesType(c.n[0], c.n[1]) : null },
    { re: /\badd_column\b/, make: (c) => c.n.length >= 2 ? (requiredNoDefault(c.args, /\bnull:\s*false\b/, /\bdefault:/) ? addsRequired(c.n[0], c.n[1]) : addsColumn(c.n[0], c.n[1])) : null },
    { re: /\badd_(?:reference|belongs_to)\b/, make: (c) => c.n.length >= 2 ? (requiredNoDefault(c.args, /\bnull:\s*false\b/, /\bdefault:/) ? addsRequired(c.n[0], `${c.n[1]}_id`) : addsColumn(c.n[0], `${c.n[1]}_id`)) : null },
    { re: /\bremove_(?:reference|belongs_to)\b/, make: (c) => c.n.length >= 2 ? dropsColumn(c.n[0], `${c.n[1]}_id`) : null },
    { re: /\bremove_timestamps\b/, make: (c) => [dropsColumn(T(c), "created_at"), dropsColumn(T(c), "updated_at")] },
    { re: /\badd_index\b/, make: (c) => /\bunique:\s*true\b/.test(c.args) ? addsRule(T(c)) : harmless(T(c)) },
    { re: /\badd_(?:foreign_key|check_constraint|unique_constraint|exclusion_constraint)\b/, make: (c) => /\bvalidate:\s*false\b/.test(c.args) ? harmless(T(c)) : addsRule(T(c)) },
    { re: /\b(?:remove_index|remove_foreign_key|remove_check_constraint|create_table|create_join_table|add_timestamps|enable_extension|validate_foreign_key|validate_check_constraint|create_enum|add_enum_value)\b/, make: (c) => harmless(c.n[0] ?? null) },
    { re: /\b[a-z]\.remove\b(?!_)/, make: (c) => c.table && !c.creating ? c.n.map((col) => dropsColumn(c.table as string, col)) : null },
    { re: /\b[a-z]\.rename\b/, make: (c) => c.table && !c.creating && c.n.length >= 2 ? renamesColumn(c.table, c.n[0], c.n[1]) : null },
    { re: /\b[a-z]\.change\b(?!_)/, make: (c) => c.table && !c.creating && c.n.length >= 1 ? changesType(c.table, c.n[0]) : null },
    { re: /\b[a-z]\.remove_(?:references|belongs_to)\b/, make: (c) => c.table && !c.creating && c.n.length ? dropsColumn(c.table, `${c.n[0]}_id`) : null },
    { re: /(?<![\w.])execute\b/, make: () => "sql" },
    { re: /\b([A-Z]\w*(?:::\w+)*)[\w.()]*\.update_all\b/, make: (c) => rewritesRows(c.m[1]) },
    { re: /\b([A-Z]\w*(?:::\w+)*)[\w.()]*\.(?:delete_all|destroy_all)\b/, make: (c) => deletesRows(c.m[1]) },
  ],
};

// ── Ecto ───────────────────────────────────────────────────────────────────────────────────────────────────────────
const ECTO: Dialect = {
  framework: "Ecto",
  blocks: [[/\balter\s+table\b/, false], [/\bcreate(?:_if_not_exists)?\s+table\b/, true]],
  rules: [
    { re: /\bdrop(?:_if_exists)?\s+table\b/, make: (c) => dropsTable(T(c)) },
    { re: /\brename\s+table\b/, make: (c) => c.n.length >= 3 ? renamesColumn(c.n[0], c.n[1], c.n[2]) : c.n.length === 2 ? renamesTable(c.n[0], c.n[1]) : null },
    { re: /(?<![\w.])remove(?:_if_exists)?\b/, make: (c) => c.table && !c.creating && c.n.length ? dropsColumn(c.table, c.n[0]) : null },
    { re: /(?<![\w.])modify\b/, make: (c) => c.table && !c.creating && c.n.length ? changesColumn(c.table, c.n[0]) : null },
    { re: /(?<![\w.])add(?:_if_not_exists)?\b/, make: (c) => c.table && !c.creating && c.n.length ? (requiredNoDefault(c.args, /\bnull:\s*false\b/, /\bdefault:/) ? addsRequired(c.table, c.n[0]) : addsColumn(c.table, c.n[0])) : null },
    { re: /\bcreate(?:_if_not_exists)?\s+(?:unique_index|constraint)\b/, make: (c) => addsRule(T(c)) },
    { re: /\b(?:create(?:_if_not_exists)?\s+(?:index|table)|drop(?:_if_exists)?\s+(?:index|constraint))\b/, make: (c) => harmless(c.n[0] ?? null) },
    { re: /(?<![\w.])execute\b/, make: () => "sql" },
  ],
};

// ── Django ─────────────────────────────────────────────────────────────────────────────────────────────────────────
const model = (c: Ctx) => kw(c.args, "model_name") ?? c.n[0] ?? "a model";
const DJANGO: Dialect = {
  framework: "Django",
  rules: [
    { re: /\bmigrations\.RemoveField\b(?=\s*\()/, make: (c) => dropsColumn(model(c), kw(c.args, "name") ?? c.n[1] ?? "a field") },
    { re: /\bmigrations\.DeleteModel\b(?=\s*\()/, make: (c) => dropsTable(kw(c.args, "name") ?? T(c)) },
    { re: /\bmigrations\.RenameField\b(?=\s*\()/, make: (c) => renamesColumn(model(c), kw(c.args, "old_name") ?? c.n[1] ?? "a field", kw(c.args, "new_name") ?? c.n[2] ?? "a new name") },
    { re: /\bmigrations\.RenameModel\b(?=\s*\()/, make: (c) => renamesTable(kw(c.args, "old_name") ?? T(c), kw(c.args, "new_name") ?? c.n[1] ?? "a new name") },
    { re: /\bmigrations\.AlterModelTable\b(?=\s*\()/, make: (c) => renamesTable(kw(c.args, "name") ?? T(c), kw(c.args, "table") ?? c.n[1] ?? "a new name") },
    { re: /\bmigrations\.AlterField\b(?=\s*\()/, make: (c) => changesColumn(model(c), kw(c.args, "name") ?? c.n[1] ?? "a field") },
    { re: /\bmigrations\.AddField\b(?=\s*\()/, make: (c) => {
      const t = model(c); const f = kw(c.args, "name") ?? c.n[1] ?? "a field";
      if (/\bnull\s*=\s*True\b|\bdb_default\s*=|ManyToManyField/.test(c.args)) return addsColumn(t, f);
      return addsRequired(t, f, " in the database (Django fills existing rows, then removes the default unless db_default is set)");
    } },
    { re: /\bmigrations\.(?:AddConstraint|AlterUniqueTogether)\b(?=\s*\()/, make: (c) => addsRule(model(c)) },
    { re: /\bmigrations\.(?:CreateModel|AddIndex|RemoveIndex|RemoveConstraint|AlterModelOptions|AlterModelManagers|AlterIndexTogether|RenameIndex)\b(?=\s*\()/, make: (c) => harmless(kw(c.args, "name") ?? kw(c.args, "model_name")) },
    { re: /\bmigrations\.RunSQL\b(?=\s*\()/, make: () => "sql" },
    { re: /\bmigrations\.RunPython\b(?=\s*\()/, make: () => runsCode("Runs Python against the data.") },
  ],
};

// ── Alembic ────────────────────────────────────────────────────────────────────────────────────────────────────────
const alembicTable = (c: Ctx): { table: string; rest: string[] } => (c.m[1] === "op" ? { table: T(c), rest: c.n.slice(1) } : { table: c.table ?? "a table", rest: c.n });
const ALEMBIC: Dialect = {
  framework: "Alembic",
  blocks: [[/\bbatch_alter_table\b/, false]],
  rules: [
    { re: /\b(\w+)\.drop_column\b/, make: (c) => { const a = alembicTable(c); return dropsColumn(a.table, a.rest[0] ?? "a column"); } },
    { re: /\bop\.drop_table\b/, make: (c) => dropsTable(T(c)) },
    { re: /\bop\.rename_table\b/, make: (c) => c.n.length >= 2 ? renamesTable(c.n[0], c.n[1]) : null },
    { re: /\b(\w+)\.alter_column\b/, make: (c) => {
      const a = alembicTable(c); const col = a.rest[0] ?? "a column"; const out: Classified[] = [];
      const to = kw(c.args, "new_column_name"); if (to) out.push(renamesColumn(a.table, col, to));
      if (/\btype_\s*=/.test(c.args)) out.push(changesType(a.table, col));
      if (/(?<!existing_)\bnullable\s*=\s*False\b/.test(c.args)) out.push(makesRequired(a.table, col));
      if (/(?<!existing_)\bserver_default\s*=\s*None\b/.test(c.args)) out.push(dropsDefault(a.table, col));
      if (!out.length) out.push(/(?<!existing_)\b(nullable\s*=\s*True|server_default\s*=|comment\s*=)/.test(c.args) ? harmless(`${a.table}.${col}`) : changesColumn(a.table, col));
      return out;
    } },
    { re: /\b(\w+)\.add_column\b/, make: (c) => { const a = alembicTable(c); const col = /Column\(\s*["']([\w$]+)["']/.exec(c.args)?.[1] ?? a.rest[0] ?? "a column"; return requiredNoDefault(c.args, /\bnullable\s*=\s*False\b/, /\bserver_default\s*=/) ? addsRequired(a.table, col) : addsColumn(a.table, col); } },
    { re: /\b(\w+)\.create_(?:unique_constraint|check_constraint|foreign_key|primary_key|exclude_constraint)\b/, make: (c) => addsRule(c.m[1] === "op" ? (c.n[1] ?? T(c)) : (c.table ?? "a table")) },
    { re: /\b(\w+)\.create_index\b/, make: (c) => /\bunique\s*=\s*True\b/.test(c.args) ? addsRule(c.m[1] === "op" ? (c.n[1] ?? T(c)) : (c.table ?? "a table")) : harmless(null) },
    { re: /\b\w+\.(?:create_table|drop_index|drop_constraint|create_table_comment|bulk_insert)\b/, make: () => harmless(null) },
    { re: /\b\w+\.execute\b/, make: () => "sql" },
  ],
};

// ── JavaScript and TypeScript: Sequelize, TypeORM, Knex, Kysely ────────────────────────────────────────────────────
const SEQUELIZE: Dialect = {
  framework: "Sequelize",
  rules: [
    { re: /\bqueryInterface\.removeColumn\b/, make: (c) => c.n.length >= 2 ? dropsColumn(c.n[0], c.n[1]) : null },
    { re: /\bqueryInterface\.dropTable\b/, make: (c) => dropsTable(T(c)) },
    { re: /\bqueryInterface\.dropAllTables\b/, make: () => dropsTable("every table") },
    { re: /\bqueryInterface\.renameColumn\b/, make: (c) => c.n.length >= 3 ? renamesColumn(c.n[0], c.n[1], c.n[2]) : null },
    { re: /\bqueryInterface\.renameTable\b/, make: (c) => c.n.length >= 2 ? renamesTable(c.n[0], c.n[1]) : null },
    { re: /\bqueryInterface\.changeColumn\b/, make: (c) => c.n.length >= 2 ? (/\ballowNull:\s*false\b/.test(c.args) ? [makesRequired(c.n[0], c.n[1]), changesColumn(c.n[0], c.n[1])] : changesColumn(c.n[0], c.n[1])) : null },
    { re: /\bqueryInterface\.addColumn\b/, make: (c) => c.n.length >= 2 ? (requiredNoDefault(c.args, /\ballowNull:\s*false\b/, /\bdefaultValue:/) ? addsRequired(c.n[0], c.n[1]) : addsColumn(c.n[0], c.n[1])) : null },
    { re: /\bqueryInterface\.addConstraint\b/, make: (c) => addsRule(T(c)) },
    { re: /\bqueryInterface\.addIndex\b/, make: (c) => /\bunique:\s*true\b/.test(c.args) ? addsRule(T(c)) : harmless(T(c)) },
    { re: /\bqueryInterface\.(?:removeConstraint|removeIndex|createTable|bulkInsert|createSchema)\b/, make: (c) => harmless(c.n[0] ?? null) },
    { re: /\bqueryInterface\.bulkDelete\b/, make: (c) => deletesRows(c.n[0] ?? null) },
    { re: /\bqueryInterface\.bulkUpdate\b/, make: (c) => rewritesRows(c.n[0] ?? null) },
    { re: /\bsequelize\.query\b/, make: () => "sql" },
  ],
};
const TYPEORM: Dialect = {
  framework: "TypeORM",
  rules: [
    { re: /\bqueryRunner\.query\b/, make: () => "sql" },
    { re: /\bqueryRunner\.dropColumns?\b/, make: (c) => c.n.length >= 2 ? c.n.slice(1).map((col) => dropsColumn(c.n[0], col)) : null },
    { re: /\bqueryRunner\.dropTable\b/, make: (c) => dropsTable(T(c)) },
    { re: /\bqueryRunner\.clearTable\b/, make: (c) => deletesRows(c.n[0] ?? null) },
    { re: /\bqueryRunner\.renameColumn\b/, make: (c) => c.n.length >= 3 ? renamesColumn(c.n[0], c.n[1], c.n[2]) : null },
    { re: /\bqueryRunner\.renameTable\b/, make: (c) => c.n.length >= 2 ? renamesTable(c.n[0], c.n[1]) : null },
    { re: /\bqueryRunner\.changeColumns?\b/, make: (c) => c.n.length >= 2 ? changesColumn(c.n[0], c.n[1]) : null },
    { re: /\bqueryRunner\.addColumns?\b/, make: (c) => { const col = kw(c.args, "name") ?? c.n[1] ?? "a column"; return /\bisNullable:\s*true\b|\bdefault:|\bisGenerated:\s*true\b/.test(c.args) ? addsColumn(T(c), col) : addsRequired(T(c), col); } },
    { re: /\bqueryRunner\.create(?:ForeignKeys?|UniqueConstraints?|CheckConstraints?|PrimaryKey|ExclusionConstraints?)\b/, make: (c) => addsRule(T(c)) },
    { re: /\bqueryRunner\.createIndex\b/, make: (c) => /\bisUnique:\s*true\b/.test(c.args) ? addsRule(T(c)) : harmless(T(c)) },
    { re: /\bqueryRunner\.(?:createTable|dropIndex|dropForeignKeys?|dropUniqueConstraints?|dropCheckConstraints?|createSchema)\b/, make: (c) => harmless(c.n[0] ?? null) },
  ],
};
const BUILDER: Dialect = {
  framework: "Knex or Kysely",
  blocks: [[/\.(?:alterTable|table)\b(?=\s*\()/, false], [/\.createTable(?:IfNotExists)?\b/, true]],
  rules: [
    { re: /\.dropTable(?:IfExists)?\b/, make: (c) => dropsTable(T(c)) },
    { re: /\.renameTable\b/, make: (c) => c.n.length >= 2 ? renamesTable(c.n[0], c.n[1]) : null },
    { re: /\.renameTo\b/, make: (c) => c.table && c.n.length ? renamesTable(c.table, c.n[0]) : null },
    { re: /\.dropColumns?\b/, make: (c) => c.n.length ? c.n.map((col) => dropsColumn(c.table ?? "a table", col)) : null },
    { re: /\.dropTimestamps\b/, make: (c) => [dropsColumn(c.table ?? "a table", "created_at"), dropsColumn(c.table ?? "a table", "updated_at")] },
    { re: /\.renameColumn\b/, make: (c) => c.n.length >= 2 ? renamesColumn(c.table ?? "a table", c.n[0], c.n[1]) : null },
    { re: /\.alter\(\s*\)/, make: (c) => changesColumn(c.table ?? "a table", columnOnLine(c) ?? "a column") },
    { re: /\.notNullable\(\s*\)|\.notNull\(\s*\)/, make: (c) => { if (!c.table || c.creating) return null; const rest = statementAround(c); if (/\.alter\(\s*\)/.test(rest)) return makesRequired(c.table, columnOnLine(c) ?? "a column"); return /\.defaultTo\(|\.default\(/.test(rest) ? null : addsRequired(c.table, columnOnLine(c) ?? "a column"); } },
    { re: /\.unique\(/, make: (c) => c.table && !c.creating ? addsRule(c.table) : null },
    { re: /\.(?:dropForeign|dropIndex|dropUnique|dropPrimary|createTable|createIndex)\b/, make: (c) => harmless(c.table) },
    { re: /\.raw\b(?=\s*\()/, make: () => "sql" },
    { re: /\bsql`/, make: (c) => { const end = c.text.indexOf("`", c.index); const body = end < 0 ? "" : c.text.slice(c.index, end); return /\$\{/.test(body) ? DYNAMIC_SQL : null; } },
    { re: /\.(?:del|delete|truncate)\(\s*\)/, make: (c) => deletesRows(/\bknex\(\s*["'`]([\w.]+)["'`]/.exec(statementAround(c))?.[1] ?? null) },
    { re: /\bknex\(\s*["'`]([\w.]+)["'`]\s*\)[\s\S]{0,200}?\.update\(/, make: (c) => rewritesRows(c.m[1]) },
  ],
};
/** The statement a match sits in: back to the previous ";" or blank line, forward to the next. */
function statementAround(c: Ctx): string {
  const from = Math.max(c.text.lastIndexOf(";", c.m.index), c.text.lastIndexOf("\n", c.m.index)) + 1; let to = c.text.indexOf(";", c.index); const nl = c.text.indexOf("\n", c.index);
  if (to < 0 || (nl >= 0 && nl < to && !/^[ \t]*\./.test(c.text.slice(nl + 1, nl + 40)))) to = nl < 0 ? c.text.length : nl;
  return c.text.slice(from, to);
}
function columnOnLine(c: Ctx): string | null {
  const from = Math.max(c.text.lastIndexOf(";", c.m.index), c.text.lastIndexOf("\n", c.m.index)) + 1;
  return /\.\w+\(\s*["'`]([\w$]+)["'`]/.exec(c.text.slice(from, c.m.index + 1))?.[1] ?? null;
}

// ── Laravel ────────────────────────────────────────────────────────────────────────────────────────────────────────
const LARAVEL_TYPES = "string|char|text|mediumText|longText|tinyText|integer|tinyInteger|smallInteger|mediumInteger|bigInteger|unsignedInteger|unsignedBigInteger|unsignedTinyInteger|unsignedSmallInteger|boolean|json|jsonb|date|dateTime|dateTimeTz|timestamp|timestampTz|time|decimal|float|double|uuid|ulid|foreignId|foreignUuid|foreignUlid|enum|binary|ipAddress|macAddress|year";
const LARAVEL: Dialect = {
  framework: "Laravel",
  blocks: [[/\bSchema::table\b/, false], [/\bSchema::create\b/, true]],
  rules: [
    { re: /\bSchema::drop(?:IfExists)?\b/, make: (c) => dropsTable(T(c)) },
    { re: /\bSchema::rename\b/, make: (c) => c.n.length >= 2 ? renamesTable(c.n[0], c.n[1]) : null },
    { re: /->dropColumn\b/, make: (c) => c.n.length ? c.n.map((col) => dropsColumn(c.table ?? "a table", col)) : null },
    { re: /->(dropTimestamps(?:Tz)?|dropSoftDeletes(?:Tz)?|dropRememberToken|dropMorphs)\b/, make: (c) => ({ ...dropsColumn(c.table ?? "a table", c.m[1].replace(/^drop/, "").replace(/Tz$/, "").replace(/^./, (x) => x.toLowerCase())), object: c.table }) },
    { re: /->renameColumn\b/, make: (c) => c.n.length >= 2 ? renamesColumn(c.table ?? "a table", c.n[0], c.n[1]) : null },
    { re: new RegExp(`\\$\\w+->(?:${LARAVEL_TYPES})\\b`), make: (c) => {
      if (!c.table || c.creating || !c.n.length) return null;
      const end = c.text.indexOf(";", c.index); const rest = c.text.slice(c.index, end < 0 ? c.index + 300 : end);
      if (/->change\(\s*\)/.test(rest)) return changesColumn(c.table, c.n[0]);
      return /->nullable\(\s*(true)?\s*\)|->default\(|->useCurrent\(|->storedAs\(|->virtualAs\(|->autoIncrement\(/.test(rest) ? addsColumn(c.table, c.n[0]) : addsRequired(c.table, c.n[0]);
    } },
    { re: /->(?:unique|foreign)\(/, make: (c) => c.table && !c.creating ? addsRule(c.table) : null },
    { re: /->(?:dropForeign|dropIndex|dropUnique|dropPrimary|dropConstrainedForeignId)\b/, make: (c) => c.m[0].includes("ConstrainedForeignId") ? dropsColumn(c.table ?? "a table", c.n[0] ?? "a column") : harmless(c.table) },
    { re: /\bSchema::create\b/, make: (c) => harmless(c.n[0] ?? null) },
    { re: /\bDB::(?:statement|unprepared|update|delete|insert)\b/, make: () => "sql" },
    { re: /\bDB::table\(\s*["']([\w.]+)["']\s*\)[\s\S]{0,200}?->(delete|truncate|update)\(/, make: (c) => c.m[2] === "update" ? rewritesRows(c.m[1]) : deletesRows(c.m[1]) },
  ],
};

// ── EF Core ────────────────────────────────────────────────────────────────────────────────────────────────────────
const ef = (c: Ctx, key: string, i: number) => kw(c.args, key) ?? c.n[i] ?? null;
const EFCORE: Dialect = {
  framework: "EF Core",
  rules: [
    { re: /\bmigrationBuilder\.DropColumn\b/, make: (c) => dropsColumn(ef(c, "table", 1) ?? "a table", ef(c, "name", 0) ?? "a column") },
    { re: /\bmigrationBuilder\.DropTable\b/, make: (c) => dropsTable(ef(c, "name", 0) ?? "a table") },
    { re: /\bmigrationBuilder\.RenameColumn\b/, make: (c) => renamesColumn(ef(c, "table", 1) ?? "a table", ef(c, "name", 0) ?? "a column", ef(c, "newName", 2) ?? "a new name") },
    { re: /\bmigrationBuilder\.RenameTable\b/, make: (c) => renamesTable(ef(c, "name", 0) ?? "a table", ef(c, "newName", 1) ?? "a new name") },
    { re: /\bmigrationBuilder\.AlterColumn\b/, make: (c) => {
      const t = ef(c, "table", 1) ?? "a table"; const col = ef(c, "name", 0) ?? "a column"; const out: Classified[] = [];
      const type = /(?<![A-Za-z])type:\s*"([^"]+)"/.exec(c.args)?.[1]; const old = /\boldType:\s*"([^"]+)"/.exec(c.args)?.[1];
      if (type && old && type !== old) out.push(changesType(t, col));
      if (/(?<![A-Za-z])nullable:\s*false\b/.test(c.args) && /\boldNullable:\s*true\b/.test(c.args)) out.push(makesRequired(t, col));
      return out.length ? out : changesColumn(t, col);
    } },
    { re: /\bmigrationBuilder\.AddColumn\b/, make: (c) => { const t = ef(c, "table", 1) ?? "a table"; const col = ef(c, "name", 0) ?? "a column"; return requiredNoDefault(c.args, /(?<![A-Za-z])nullable:\s*false\b/, /\bdefaultValue(?:Sql)?:|\bcomputedColumnSql:/) ? addsRequired(t, col) : addsColumn(t, col); } },
    { re: /\bmigrationBuilder\.CreateIndex\b/, make: (c) => /\bunique:\s*true\b/.test(c.args) ? addsRule(ef(c, "table", 1) ?? "a table") : harmless(null) },
    { re: /\bmigrationBuilder\.Add(?:ForeignKey|UniqueConstraint|CheckConstraint|PrimaryKey)\b/, make: (c) => addsRule(ef(c, "table", 1) ?? "a table") },
    { re: /\bmigrationBuilder\.(?:DropIndex|DropForeignKey|DropUniqueConstraint|DropCheckConstraint|DropPrimaryKey|CreateTable|InsertData|EnsureSchema|CreateSequence)\b/, make: () => harmless(null) },
    { re: /\bmigrationBuilder\.DeleteData\b/, make: (c) => deletesRows(ef(c, "table", 0)) },
    { re: /\bmigrationBuilder\.UpdateData\b/, make: (c) => rewritesRows(ef(c, "table", 0)) },
    { re: /\bmigrationBuilder\.Sql\b/, make: () => "sql" },
  ],
};

// ── Go and JVM migrations that run SQL text ────────────────────────────────────────────────────────────────────────
const GO: Dialect = { framework: "Go", rules: [{ re: /\.Exec(?:Context)?\b(?=\s*\()/, make: () => "sql" }] };
const JDBC: Dialect = { framework: "JDBC", rules: [{ re: /\.(?:execute|executeUpdate|addBatch)\b(?=\s*\()/, make: () => "sql" }, { re: /\.update\b(?=\s*\(\s*["'])/, make: () => "sql" }] };

// ── Liquibase changelogs ───────────────────────────────────────────────────────────────────────────────────────────
type Attr = (name: string) => string | null;
function liquibaseChange(tag: string, attr: Attr, body: string): Classified | null {
  const t = attr("tableName") ?? "a table"; const col = attr("columnName") ?? /\bname\s*[=:]\s*["']?([\w$]+)/.exec(body)?.[1] ?? "a column";
  switch (tag) {
    case "dropColumn": return dropsColumn(t, col);
    case "dropTable": return dropsTable(t);
    case "renameColumn": return renamesColumn(t, attr("oldColumnName") ?? "a column", attr("newColumnName") ?? "a new name");
    case "renameTable": return renamesTable(attr("oldTableName") ?? "a table", attr("newTableName") ?? "a new name");
    case "modifyDataType": return changesType(t, col);
    case "addNotNullConstraint": return makesRequired(t, col);
    case "dropDefaultValue": return dropsDefault(t, col);
    case "addUniqueConstraint": case "addForeignKeyConstraint": case "addCheckConstraint": case "addPrimaryKey": return addsRule(attr("tableName") ?? attr("baseTableName") ?? "a table");
    case "createIndex": return /unique\s*[=:]\s*["']?true/.test(body) ? addsRule(t) : harmless(t);
    case "addColumn": return /nullable\s*[=:]\s*["']?false/.test(body) && !/defaultValue\w*\s*[=:]/.test(body) ? addsRequired(t, col) : addsColumn(t, col);
    case "delete": return deletesRows(attr("tableName"));
    case "update": return rewritesRows(attr("tableName"));
    case "sqlFile": case "customChange": case "executeCommand": case "loadUpdateData": return runsCode(tag === "sqlFile" ? "Runs SQL from another file." : "Runs a custom change.");
    case "createTable": case "dropNotNullConstraint": case "dropUniqueConstraint": case "dropForeignKeyConstraint": case "dropIndex": case "insert": case "createSequence": case "addDefaultValue": case "loadData": case "createView": return harmless(attr("tableName"));
    default: return null;
  }
}
const LIQUIBASE_TAGS = "dropColumn|dropTable|renameColumn|renameTable|modifyDataType|addNotNullConstraint|dropDefaultValue|addUniqueConstraint|addForeignKeyConstraint|addCheckConstraint|addPrimaryKey|createIndex|addColumn|delete|update|sqlFile|customChange|executeCommand|loadUpdateData|createTable|dropNotNullConstraint|dropUniqueConstraint|dropForeignKeyConstraint|dropIndex|insert|createSequence|addDefaultValue|loadData|createView";

function readLiquibaseXml(source: string, sql: SqlReader): CodeOp[] {
  let text = source.replace(/<!--[\s\S]*?-->/g, (m) => m.replace(/[^\n]/g, " "));
  text = text.replace(/<rollback\b[\s\S]*?(?:<\/rollback>|\/>)/g, (m) => m.replace(/[^\n]/g, " "));
  const out: Array<CodeOp & { at: number }> = [];
  const re = new RegExp(`<(?:\\w+:)?(${LIQUIBASE_TAGS}|sql)\\b([^>]*?)(/?)>`, "g"); let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    const tag = m[1]; const attrs = m[2]; const selfClosed = m[3] === "/";
    let endOwn = m.index + m[0].length;
    if (!selfClosed) { const r = new RegExp(`</(?:\\w+:)?${tag}>`, "g"); r.lastIndex = endOwn; const e = r.exec(text); endOwn = e ? e.index : Math.min(text.length, endOwn + 2000); }
    const body = attrs + text.slice(m.index + m[0].length, endOwn);
    const line = lineAt(text, m.index);
    if (tag === "sql") {
      const inner = text.slice(m.index + m[0].length, endOwn).replace(/<!\[CDATA\[|\]\]>/g, "").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
      for (const r of sql(inner)) out.push({ kind: r.kind, object: r.object, why: r.why, saferWay: r.saferWay, line: line + r.line - 1, statement: r.statement, at: m.index });
      continue;
    }
    const attr: Attr = (name) => new RegExp(`\\b${name}\\s*=\\s*["']([^"']+)["']`).exec(attrs)?.[1] ?? null;
    const c = liquibaseChange(tag, attr, body);
    if (c) out.push({ ...c, line, statement: clip(m[0]), at: m.index });
  }
  return out.sort((a, b) => a.at - b.at).map((f) => { const { at, ...op } = f; void at; return op; });
}

function readLiquibaseYaml(source: string, sql: SqlReader): CodeOp[] {
  const lines = source.split("\n"); const out: CodeOp[] = [];
  const indent = (l: string) => l.length - l.trimStart().length;
  // Blank rollback blocks: the key line and every deeper line after it.
  for (let i = 0; i < lines.length; i++) {
    if (!/^\s*-?\s*rollback\s*:/.test(lines[i])) continue;
    const base = indent(lines[i]); lines[i] = "";
    for (let j = i + 1; j < lines.length && (lines[j].trim() === "" || indent(lines[j]) > base); j++) lines[j] = "";
  }
  const re = new RegExp(`^\\s*-\\s*(${LIQUIBASE_TAGS}|sql)\\s*:(.*)$`);
  for (let i = 0; i < lines.length; i++) {
    const m = re.exec(lines[i].replace(/^\s*#.*$/, "")); if (!m) continue;
    const base = indent(lines[i]); const block: string[] = []; let j = i + 1;
    for (; j < lines.length && (lines[j].trim() === "" || indent(lines[j]) > base); j++) block.push(lines[j]);
    const body = block.join("\n");
    if (m[1] === "sql") {
      const inline = m[2].trim();
      let text = inline && !/^[|>]/.test(inline) ? inline.replace(/^["']|["']$/g, "") : "";
      if (!text) { const k = block.findIndex((l) => /^\s*sql\s*:/.test(l)); if (k >= 0) { const v = block[k].replace(/^\s*sql\s*:\s*/, ""); text = /^[|>]/.test(v) || !v ? block.slice(k + 1).filter((l) => indent(l) > indent(block[k]) || !l.trim()).join("\n") : v.replace(/^["']|["']$/g, ""); } else if (/^[|>]/.test(inline)) text = body; }
      if (!text.trim()) { out.push({ ...DYNAMIC_SQL, line: i + 1, statement: clip(lines[i]) }); continue; }
      for (const r of sql(text)) out.push({ kind: r.kind, object: r.object, why: r.why, saferWay: r.saferWay, line: i + 1, statement: r.statement });
      continue;
    }
    const attr: Attr = (name) => new RegExp(`^\\s*${name}\\s*:\\s*["']?([\\w.$-]+)`, "m").exec(body)?.[1] ?? null;
    const c = liquibaseChange(m[1], attr, body.replace(/^\s*(tableName|schemaName|catalogName)\s*:.*$/gm, ""));
    if (c) out.push({ ...c, line: i + 1, statement: clip(lines[i]) });
  }
  return out;
}

/** True for changelog files V19 reads as Liquibase. */
export function isChangelogPath(path: string): boolean {
  const p = path.toLowerCase();
  if (!/\.(xml|ya?ml)$/.test(p)) return false;
  return /(^|\/)(liquibase|changelogs?|db\/changelog)\//.test(p) || /changelog[^/]*\.(xml|ya?ml)$/.test(p);
}

/**
 * Reads one migration written as code. `text` is the text the release adds. `sql` classifies SQL found in plain
 * strings (the SQL reader, passed in so this file stays free of a circular import).
 */
export function readCodeMigration(path: string, text: string, sql: SqlReader): CodeMigrationRead {
  const p = path.toLowerCase(); const ext = p.split(".").pop() ?? "";
  if (ext === "xml") return /<(?:\w+:)?(databaseChangeLog|changeSet)\b/.test(text) ? { framework: "Liquibase", ops: readLiquibaseXml(text, sql) } : { framework: null, ops: [] };
  if (ext === "yaml" || ext === "yml") return /\b(databaseChangeLog|changeSet)\s*:/.test(text) ? { framework: "Liquibase", ops: readLiquibaseYaml(text, sql) } : { framework: null, ops: [] };
  if (ext === "rb") { const t = upOnly(stripLineComments(text, /^\s*#/), /^[ \t]*def\s+(?:self\.)?up\b/m, /^[ \t]*def\s+(?:self\.)?down\b/m); return { framework: RAILS.framework, ops: run(t, RAILS, sql) }; }
  if (ext === "ex" || ext === "exs") { const t = upOnly(stripLineComments(text, /^\s*#/), /^[ \t]*def\s+up\b/m, /^[ \t]*def\s+down\b/m); return { framework: ECTO.framework, ops: run(t, ECTO, sql) }; }
  if (ext === "py") {
    const t = upOnly(stripLineComments(text, /^\s*#/), /^[ \t]*def\s+upgrade\b/m, /^[ \t]*def\s+downgrade\b/m);
    const dialect = /\bmigrations\.\w+\(/.test(t) && !/\bop\.\w+\(/.test(t) ? DJANGO : ALEMBIC;
    return { framework: dialect.framework, ops: run(t, dialect, sql) };
  }
  if (/^(ts|js|mjs|cjs)$/.test(ext)) {
    const t = upOnly(stripLineComments(text, /^\s*\/\//), /\b(?:exports\.up\b|export\s+(?:async\s+)?function\s+up\b|export\s+const\s+up\b|function\s+up\b|(?:async\s+)?up\s*[(:=])/, /\b(?:exports\.down\b|export\s+(?:async\s+)?function\s+down\b|export\s+const\s+down\b|function\s+down\b|(?:async\s+)?down\s*[(:=])/);
    const dialect = /\bqueryInterface\b/.test(t) ? SEQUELIZE : /\bqueryRunner\b/.test(t) ? TYPEORM : BUILDER;
    return { framework: dialect.framework, ops: run(t, dialect, sql) };
  }
  if (ext === "php") { const t = upOnly(stripLineComments(text, /^\s*(\/\/|#)/), /\bfunction\s+up\s*\(/, /\bfunction\s+down\s*\(/); return { framework: LARAVEL.framework, ops: run(t, LARAVEL, sql) }; }
  if (ext === "cs") { const t = upOnly(stripLineComments(text, /^\s*\/\//), /\bvoid\s+Up\s*\(/, /\bvoid\s+Down\s*\(/); return { framework: EFCORE.framework, ops: run(t, EFCORE, sql) }; }
  if (ext === "go") { const t = upOnly(stripLineComments(text, /^\s*\/\//), /\bfunc\s+[Uu]p\w*\s*\(/, /\bfunc\s+[Dd]own\w*\s*\(/); return { framework: GO.framework, ops: run(t, GO, sql) }; }
  if (/^(java|kt|scala)$/.test(ext)) return { framework: JDBC.framework, ops: run(stripLineComments(text, /^\s*\/\//), JDBC, sql) };
  return { framework: null, ops: [] };
}
