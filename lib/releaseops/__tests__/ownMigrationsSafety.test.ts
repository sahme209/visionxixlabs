import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { analyzeMigrations } from "../migrationRisk";

/**
 * Dogfooding: V19's own database migrations must pass the same Migration safety check V19 runs for
 * customers. A destructive statement (DROP, TRUNCATE, rename, type change, unbounded DELETE/UPDATE) fails
 * CI unless the line before it carries `-- v19:allow-destructive <why this is safe>`.
 *
 * Migrations that were already applied in production cannot be edited (their checksum is recorded), so
 * the few that predate this check are listed here by name with the statement that was reviewed.
 */
const APPLIED_BEFORE_THIS_CHECK: Record<string, { rule: string; reason: string }> = {
  "20261013120000_add_gateway_usage_reconciliation": { rule: "update_without_where", reason: "One-time backfill of the new billedCents column from costCents on every row; applied 2026-10-13." },
};

const dir = join(process.cwd(), "prisma", "migrations");
const migrations = readdirSync(dir).filter((d) => /^\d{14}_[a-z0-9_]+$/.test(d)).sort()
  .map((d) => ({ path: d, sql: readFileSync(join(dir, d, "migration.sql"), "utf8") }));

describe("V19's own migrations pass Migration safety", () => {
  it("has migrations to check", () => {
    expect(migrations.length).toBeGreaterThan(100);
  });

  it("has no unmarked destructive statement", () => {
    const unexpected = analyzeMigrations(migrations, "postgresql")
      .filter((f) => f.severity === "destructive" && !f.allowed)
      .filter((f) => APPLIED_BEFORE_THIS_CHECK[f.file]?.rule !== f.rule)
      .map((f) => `${f.file}:${f.line} ${f.rule}: ${f.statement}`);
    expect(unexpected, "Mark intentional destructive SQL with `-- v19:allow-destructive <reason>` on the line before it, or make it additive (expand, then contract).").toEqual([]);
  });

  it("keeps the exception list to migrations that still exist and still need it", () => {
    for (const [name, { rule }] of Object.entries(APPLIED_BEFORE_THIS_CHECK)) {
      const m = migrations.find((x) => x.path === name);
      expect(m, name).toBeTruthy();
      expect(analyzeMigrations([m!], "postgresql").some((f) => f.rule === rule && !f.allowed), name).toBe(true);
    }
  });
});
