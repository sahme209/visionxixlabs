// Database setup for a self-hosted V19.
//
// Existing install (has a migration ledger): `prisma migrate deploy` applies new migrations, as usual.
// Fresh install: the migration history cannot be replayed from an empty database (it starts from
// tables that pre-date it), so the schema is created from prisma/schema.prisma, then the integrity
// guards (immutable-history triggers) that migrations add are created, and every existing migration is
// recorded as applied with its real checksum. Later upgrades then use `prisma migrate deploy`.
//
// Upgrades are checked first (migrationSafety.mjs): a database from a newer V19 is refused (no
// downgrades), a migration that would break the still-running old version is refused in the default
// rolling mode, maintenance mode refuses while anything else is connected, and, when V19_BACKUP_DIR is
// set, the newest backup there must be intact, under 2 hours old and of exactly this database state.
//   node deploy/self-hosted/migrate.mjs --plan   # print the upgrade plan, change nothing
import { createHash, randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { createReadStream, existsSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import pg from "pg";
import { backupCovers, planUpgrade } from "./migrationSafety.mjs";

const MIGRATIONS = "prisma/migrations";
const run = (args) => execFileSync("node", ["node_modules/prisma/build/index.js", ...args], {
  stdio: "inherit",
  env: { ...process.env, DATABASE_URL: prismaDatabaseUrl(process.env.DATABASE_URL ?? "", process.env.V19_DATABASE_CA_FILE) },
});

/**
 * The URL for Prisma's own schema tools. They don't read NODE_EXTRA_CA_CERTS and don't know
 * sslmode=verify-full, so a private database CA (V19_DATABASE_CA_FILE) is passed as their own
 * strict-verification settings instead. Without a CA file the URL is used unchanged.
 */
export function prismaDatabaseUrl(url, caFile) {
  if (!caFile || !url) return url;
  const u = new URL(url);
  if (u.searchParams.get("sslmode") === "verify-full") u.searchParams.set("sslmode", "require");
  if (!u.searchParams.has("sslmode")) u.searchParams.set("sslmode", "require");
  u.searchParams.set("sslcert", caFile);
  u.searchParams.set("sslaccept", "strict");
  return u.toString();
}

/** Connect, retrying while the database starts (up to V19_DB_WAIT_SECONDS, default 120). */
async function connect(applicationName = "v19-migrate") {
  const deadline = Date.now() + Number(process.env.V19_DB_WAIT_SECONDS ?? 120) * 1000;
  for (;;) {
    const client = new pg.Client({ connectionString: process.env.DATABASE_URL, application_name: applicationName });
    try { await client.connect(); return client; }
    catch (err) {
      await client.end().catch(() => {});
      if (Date.now() > deadline) throw err;
      console.log(`Waiting for the database (${err?.code ?? err?.message ?? "not reachable"})...`);
      await new Promise((r) => setTimeout(r, 3000));
    }
  }
}

/**
 * --wait: block until every migration this image carries is applied (the migrate Job of this
 * release applies them). App pods run this first, so a new version never serves on a database its
 * migrations haven't reached. Fails after V19_MIGRATE_WAIT_SECONDS (default 1800).
 */
async function waitForMigrations() {
  const local = migrationNames();
  const deadline = Date.now() + Number(process.env.V19_MIGRATE_WAIT_SECONDS ?? 1800) * 1000;
  let last = "";
  for (;;) {
    let missing = local.length;
    const client = await connect("v19-migrate-wait");
    try {
      const { rows } = await client.query(`SELECT to_regclass('public."_prisma_migrations"') IS NOT NULL AS ledger`);
      if (rows[0].ledger) {
        const { rows: done } = await client.query(`SELECT migration_name FROM "_prisma_migrations" WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL`);
        const applied = new Set(done.map((r) => r.migration_name));
        missing = local.filter((n) => !applied.has(n)).length;
      }
    } finally { await client.end().catch(() => {}); }
    if (missing === 0) { console.log(`All ${local.length} migrations of this version are applied.`); return; }
    const line = `Waiting for ${missing} migration(s) of this version to be applied by the migrate job...`;
    if (line !== last) console.log(line);
    last = line;
    if (Date.now() > deadline) throw new Error(`Gave up waiting: ${missing} migration(s) still not applied. Check the migrate job's log.`);
    await new Promise((r) => setTimeout(r, 4000));
  }
}

/** CREATE FUNCTION and CREATE TRIGGER statements from the migrations, in migration order. */
export function guardStatements(read = (name) => readFileSync(join(MIGRATIONS, name, "migration.sql"), "utf8"), names = migrationNames()) {
  const out = [];
  for (const name of names) {
    const sql = read(name);
    for (const m of sql.matchAll(/CREATE (?:OR REPLACE )?FUNCTION[\s\S]*?(\$[A-Za-z_]*\$)[\s\S]*?\1[^;]*;/g)) out.push(m[0]);
    for (const m of sql.matchAll(/CREATE TRIGGER[^;]*;/g)) out.push(m[0]);
  }
  return out;
}

export function migrationNames() {
  return readdirSync(MIGRATIONS, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).sort();
}

export function checksum(name) {
  return createHash("sha256").update(readFileSync(join(MIGRATIONS, name, "migration.sql"))).digest("hex");
}

function sha256File(path) {
  return new Promise((resolve, reject) => {
    const hash = createHash("sha256");
    createReadStream(path).on("data", (d) => hash.update(d)).on("error", reject).on("end", () => resolve(hash.digest("hex")));
  });
}

/** The newest backup manifest in a folder (backup.sh writes <stamp>.json beside <stamp>.dump). */
export function newestManifest(dir) {
  if (!dir || !existsSync(dir)) return null;
  const names = readdirSync(dir).filter((n) => /^v19-\d{8}T\d{6}Z\.json$/.test(n)).sort();
  if (!names.length) return null;
  try { return { path: join(dir, names[names.length - 1]), manifest: JSON.parse(readFileSync(join(dir, names[names.length - 1]), "utf8")) }; }
  catch { return { path: join(dir, names[names.length - 1]), manifest: { format: "unreadable" } }; }
}

/** Check the upgrade before `prisma migrate deploy` runs. Throws with the reason when it must not. */
async function checkUpgrade(client, { planOnly }) {
  const { rows: unfinished } = await client.query(`SELECT migration_name FROM "_prisma_migrations" WHERE finished_at IS NULL AND rolled_back_at IS NULL`);
  if (unfinished.length) throw new Error(`A migration did not finish (${unfinished.map((r) => r.migration_name).join(", ")}). Restore the backup taken before this upgrade, or resolve it with prisma migrate resolve after checking the database.`);
  const { rows } = await client.query(`SELECT migration_name FROM "_prisma_migrations" WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL ORDER BY migration_name`);
  const applied = rows.map((r) => r.migration_name);
  const mode = process.env.V19_UPGRADE_MODE ?? "rolling";
  const plan = planUpgrade({
    applied, local: migrationNames(), mode,
    readSql: (name) => readFileSync(join(MIGRATIONS, name, "migration.sql"), "utf8"),
    allowBreaking: (process.env.V19_ALLOW_BREAKING_MIGRATIONS ?? "").split(",").map((s) => s.trim()).filter(Boolean),
  });
  console.log(JSON.stringify({ upgradePlan: { mode, verdict: plan.verdict, pending: plan.pending, newer: plan.newer, notes: plan.reasons } }));
  if (plan.verdict !== "go" && plan.verdict !== "up_to_date") throw new Error(plan.reasons.join("\n"));
  if (plan.verdict === "up_to_date" || planOnly) return plan;
  if (mode === "maintenance") {
    const { rows: others } = await client.query(`SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND pid <> pg_backend_pid() AND backend_type = 'client backend' AND application_name NOT IN ('v19-migrate-wait')`);
    if (others[0].n > 0) throw new Error(`Maintenance mode needs the app stopped, but ${others[0].n} other connection(s) to this database are open. Stop every V19 app instance first.`);
  }
  const dir = process.env.V19_BACKUP_DIR;
  if (dir && process.env.V19_REQUIRE_BACKUP !== "false") {
    const found = newestManifest(dir);
    const file = found?.manifest?.file ? join(dir, found.manifest.file) : null;
    const check = backupCovers({
      manifest: found?.manifest ?? null,
      fileSha256: file && existsSync(file) ? await sha256File(file) : null,
      appliedHead: applied[applied.length - 1] ?? "", appliedCount: applied.length, nowMs: Date.now(),
      maxAgeMinutes: Number(process.env.V19_BACKUP_MAX_AGE_MINUTES ?? 120),
    });
    if (!check.ok) throw new Error(`Refusing to upgrade without a usable backup in ${dir}: ${check.reason}. Run backup.sh first (or set V19_REQUIRE_BACKUP=false to accept the risk).`);
    console.log(`Backup checked: ${found.manifest.file} (${found.manifest.migrationCount} migrations, ${found.manifest.createdAt}).`);
  }
  return plan;
}

async function main() {
  if (process.argv.includes("--wait")) return waitForMigrations();
  const planOnly = process.argv.includes("--plan");
  const client = await connect();
  try {
    const { rows } = await client.query(`SELECT to_regclass('public."_prisma_migrations"') IS NOT NULL AS ledger, to_regclass('public."User"') IS NOT NULL AS users`);
    if (rows[0].ledger) {
      const plan = await checkUpgrade(client, { planOnly });
      await client.end();
      if (!planOnly && plan.verdict === "go") run(["migrate", "deploy"]);
      return;
    }
    if (planOnly) { console.log(JSON.stringify({ upgradePlan: { verdict: rows[0].users ? "refuse_no_ledger" : "fresh_install" } })); await client.end(); return; }
    if (rows[0].users) throw new Error("This database has V19 tables but no migration ledger. Refusing to guess; restore from a backup or start with an empty database.");
    await client.end();
    console.log("Fresh install: creating the schema.");
    run(["db", "push"]);
    const c2 = await connect();
    try {
      await c2.query("BEGIN");
      for (const statement of guardStatements()) await c2.query(statement);
      await c2.query(`CREATE TABLE "_prisma_migrations" (
        "id" VARCHAR(36) PRIMARY KEY NOT NULL, "checksum" VARCHAR(64) NOT NULL, "finished_at" TIMESTAMPTZ,
        "migration_name" VARCHAR(255) NOT NULL, "logs" TEXT, "rolled_back_at" TIMESTAMPTZ,
        "started_at" TIMESTAMPTZ NOT NULL DEFAULT now(), "applied_steps_count" INTEGER NOT NULL DEFAULT 0)`);
      const names = migrationNames();
      for (const name of names) await c2.query(`INSERT INTO "_prisma_migrations" (id, checksum, finished_at, migration_name, started_at, applied_steps_count) VALUES ($1, $2, now(), $3, now(), 1)`, [randomUUID(), checksum(name), name]);
      await c2.query("COMMIT");
      console.log(`Fresh install ready: ${guardStatements().length} integrity guards, ${names.length} migrations recorded.`);
    } catch (err) { await c2.query("ROLLBACK").catch(() => {}); throw err; }
    finally { await c2.end(); }
  } catch (err) { await client.end().catch(() => {}); throw err; }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === realpathSync(process.argv[1])) main().catch((err) => { console.error(err instanceof Error ? err.message : err); process.exit(1); });
