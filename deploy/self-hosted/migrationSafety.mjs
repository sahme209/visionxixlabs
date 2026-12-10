// Upgrade safety for a self-hosted V19 (pure: no database, no files).
//
// While a rolling upgrade runs, the OLD version keeps serving on the database the NEW version's
// migrations have already changed. A migration is only safe for that if the old code still works
// after it: it adds (tables, nullable columns, indexes, triggers) and never removes, renames or
// tightens. This module reads each pending migration's SQL and says which kind it is, and plans the
// upgrade:
//   rolling (default)  online migrations go ahead; a breaking one is refused, with the statement
//                      named, until the app is stopped and the upgrade is run in maintenance mode.
//   maintenance        everything goes ahead, but only when nothing else is connected to the database
//                      (checked by migrate.mjs, the way Octopus refuses while a node still runs).
// A database that already has migrations this image doesn't know is from a NEWER V19: downgrades are
// refused (restore the backup taken before the upgrade instead).

/** Strip comments and dollar-quoted bodies (function code), then split into statements. */
export function statements(sql) {
  const body = String(sql)
    .replace(/\$([A-Za-z_]*)\$[\s\S]*?\$\1\$/g, "''")
    .replace(/--[^\n]*/g, "")
    .replace(/\/\*[\s\S]*?\*\//g, "");
  return body.split(";").map((s) => s.replace(/\s+/g, " ").trim()).filter(Boolean);
}

/** Split on commas that are not inside parentheses. */
function topLevelParts(text) {
  const parts = [];
  let depth = 0, cur = "";
  for (const ch of text) {
    if (ch === "(") depth++;
    if (ch === ")") depth--;
    if (ch === "," && depth === 0) { parts.push(cur.trim()); cur = ""; } else cur += ch;
  }
  if (cur.trim()) parts.push(cur.trim());
  return parts;
}

const NAME = String.raw`(?:"[^"]+"|[A-Za-z_][\w$]*)(?:\.(?:"[^"]+"|[A-Za-z_][\w$]*))?`;
const unquote = (n) => n.replace(/"/g, "").split(".").pop();

const STATEMENT_BREAKING = [
  [/^DROP TABLE\b/i, "drops a table the running version still reads"],
  [/^ALTER TYPE\b.*\bRENAME\b/i, "renames an enum or enum value the running version still uses"],
  [/^DROP TYPE\b/i, "drops a type the running version still uses"],
  [/^TRUNCATE\b/i, "empties a table"],
  [/^DELETE FROM\b/i, "deletes rows"],
];

const CLAUSE_BREAKING = [
  [/^DROP( COLUMN)?\b(?!\s+(CONSTRAINT|DEFAULT)\b)/i, "drops a column the running version still reads"],
  [/^RENAME\b/i, "renames a table or column the running version still uses"],
  [/^ALTER( COLUMN)?\b.*\b(SET DATA )?TYPE\b/i, "changes a column type (rewrites the table and may break the running version)"],
  [/^ALTER( COLUMN)?\b.*\bSET NOT NULL\b/i, "makes a column required, so the running version's inserts can fail"],
];

/**
 * One statement: "breaking" | "locking" | "online", with the reason.
 * created: tables made earlier in the same migration (new and empty, so indexes and constraints on
 * them lock nothing anyone is using).
 */
export function classifyStatement(statement, created = new Set()) {
  for (const [re, reason] of STATEMENT_BREAKING) if (re.test(statement)) return { kind: "breaking", reason };
  const alter = new RegExp(`^ALTER TABLE (?:ONLY )?(?:IF EXISTS )?(${NAME}) (.*)$`, "i").exec(statement);
  if (alter) {
    const table = unquote(alter[1]);
    for (const clause of topLevelParts(alter[2])) {
      for (const [re, reason] of CLAUSE_BREAKING) if (re.test(clause)) return { kind: "breaking", reason };
      const add = /^ADD( COLUMN)?(?! CONSTRAINT\b)\b(.*)$/i.exec(clause);
      if (add && !/^\s*(CONSTRAINT|PRIMARY|UNIQUE|FOREIGN|CHECK)\b/i.test(add[2])) {
        const def = add[2].replace(/\bIS NOT NULL\b/gi, "");
        if (/\bNOT NULL\b/i.test(def) && !/\bDEFAULT\b/i.test(def) && !created.has(table)) {
          return { kind: "breaking", reason: "adds a required column without a default, so the running version's inserts fail" };
        }
      }
      if (!created.has(table) && /^ADD\b.*\b(FOREIGN KEY|CHECK)\b/i.test(clause) && !/\bNOT VALID\b/i.test(clause)) {
        return { kind: "locking", reason: "adds a constraint that checks every row while holding a lock" };
      }
    }
    return { kind: "online", reason: "" };
  }
  const index = new RegExp(`^CREATE (?:UNIQUE )?INDEX\\b(.*?)\\bON (?:ONLY )?(${NAME})`, "i").exec(statement);
  if (index && !/\bCONCURRENTLY\b/i.test(index[1]) && !created.has(unquote(index[2]))) {
    return { kind: "locking", reason: "builds an index without CONCURRENTLY, which blocks writes to that table while it builds" };
  }
  return { kind: "online", reason: "" };
}

/** A whole migration: its worst statement decides. */
export function classifyMigration(name, sql) {
  const findings = [];
  const created = new Set();
  let kind = "online";
  for (const statement of statements(sql)) {
    const table = new RegExp(`^CREATE (?:UNLOGGED )?TABLE (?:IF NOT EXISTS )?(${NAME})`, "i").exec(statement);
    if (table) { created.add(unquote(table[1])); continue; }
    const c = classifyStatement(statement, created);
    if (c.kind === "online") continue;
    findings.push({ kind: c.kind, reason: c.reason, statement: statement.slice(0, 160) });
    if (c.kind === "breaking" || kind === "online") kind = c.kind;
  }
  return { name, kind, findings };
}

/**
 * Plan an upgrade.
 *   applied: migration names in the database ledger (finished ones)
 *   local:   migration names this image carries
 *   readSql: (name) => the migration's SQL
 *   mode:    "rolling" | "maintenance"
 *   allowBreaking: names an operator explicitly allowed in rolling mode (V19_ALLOW_BREAKING_MIGRATIONS)
 * Returns { verdict, pending, newer, migrations, reasons }:
 *   verdict "up_to_date" | "go" | "refuse_breaking" | "refuse_downgrade" | "refuse_mode"
 * @param {{ applied: string[], local: string[], readSql: (name: string) => string, mode?: string, allowBreaking?: string[] }} input
 */
export function planUpgrade({ applied, local, readSql, mode = "rolling", allowBreaking = [] }) {
  if (mode !== "rolling" && mode !== "maintenance") {
    return { verdict: "refuse_mode", pending: [], newer: [], migrations: [], reasons: [`V19_UPGRADE_MODE must be "rolling" or "maintenance", not "${mode}".`] };
  }
  const appliedSet = new Set(applied);
  const localSet = new Set(local);
  const newer = [...appliedSet].filter((n) => !localSet.has(n)).sort();
  if (newer.length) {
    return {
      verdict: "refuse_downgrade", pending: [], newer, migrations: [],
      reasons: [`This database was upgraded by a newer V19 (${newer.length} migration${newer.length === 1 ? "" : "s"} this image doesn't have, newest ${newer[newer.length - 1]}). Downgrades are not supported: run the newer image, or restore the backup taken before that upgrade.`],
    };
  }
  const pending = [...local].sort().filter((n) => !appliedSet.has(n));
  if (!pending.length) return { verdict: "up_to_date", pending, newer, migrations: [], reasons: [] };
  const migrations = pending.map((name) => classifyMigration(name, readSql(name)));
  const allowed = new Set(allowBreaking);
  const blocking = migrations.filter((m) => m.kind === "breaking" && !allowed.has(m.name));
  if (mode === "rolling" && blocking.length) {
    return {
      verdict: "refuse_breaking", pending, newer, migrations,
      reasons: blocking.map((m) => `${m.name}: ${m.findings.filter((f) => f.kind === "breaking").map((f) => f.reason).join("; ")}`)
        .concat("The running version would break while this upgrade rolls out. Stop the app and run the upgrade with V19_UPGRADE_MODE=maintenance (a short planned downtime), or, after checking it yourself, list the migration in V19_ALLOW_BREAKING_MIGRATIONS."),
    };
  }
  const reasons = migrations.filter((m) => m.kind !== "online").map((m) => `${m.name} (${m.kind}): ${m.findings.map((f) => f.reason).join("; ")}`);
  return { verdict: "go", pending, newer, migrations, reasons };
}

/** The backup check before migrating: is the newest backup recent, intact and of this exact database state? */
export function backupCovers({ manifest, fileSha256, appliedHead, appliedCount, nowMs, maxAgeMinutes = 120 }) {
  if (!manifest) return { ok: false, reason: "no backup found" };
  if (manifest.format !== "v19.backup/1") return { ok: false, reason: `unknown backup format ${manifest.format}` };
  const age = (nowMs - Date.parse(manifest.createdAt)) / 60_000;
  if (!Number.isFinite(age) || age < -5) return { ok: false, reason: "backup time is not readable" };
  if (age > maxAgeMinutes) return { ok: false, reason: `newest backup is ${Math.round(age)} minutes old (limit ${maxAgeMinutes})` };
  if (fileSha256 !== manifest.sha256) return { ok: false, reason: "backup file does not match its recorded SHA-256" };
  if ((manifest.migrationHead || "") !== (appliedHead || "") || Number(manifest.migrationCount) !== appliedCount) {
    return { ok: false, reason: "newest backup was taken from a different database state than the one being upgraded" };
  }
  return { ok: true, reason: "" };
}
