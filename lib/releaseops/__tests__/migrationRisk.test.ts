import { describe, expect, it } from "vitest";
import { analyzeMigrations, evaluateMigrationResult, splitStatements } from "../migrationRisk";

const f = (sql: string) => [{ path: "prisma/migrations/1/migration.sql", sql }];
const rules = (sql: string, dialect: "postgresql" | "mysql" = "postgresql") => analyzeMigrations(f(sql), dialect).map((x) => `${x.rule}@${x.line}${x.allowed ? "+allowed" : ""}`);

describe("migration safety", () => {
  it("splits statements, ignoring semicolons in strings, comments and $$ bodies, with start lines", () => {
    const s = splitStatements("-- a; comment\nCREATE TABLE a (x text default ';');\n/* b; */\nCREATE FUNCTION f() RETURNS void AS $$ BEGIN PERFORM 1; END $$ LANGUAGE plpgsql;\n\nSELECT 1");
    expect(s.map((x) => x.line)).toEqual([2, 4, 6]);
    expect(s[1].text).toContain("PERFORM 1; END");
  });

  it("finds destructive statements", () => {
    expect(rules(`DROP TABLE "User";\nALTER TABLE "User" DROP COLUMN "email";\nTRUNCATE logs;\nDELETE FROM sessions;\nUPDATE users SET active = false;\nALTER TABLE a RENAME COLUMN x TO y;\nALTER TABLE a ALTER COLUMN n TYPE bigint;`))
      .toEqual(["drop_table@1", "drop_column@2", "truncate@3", "delete_without_where@4", "update_without_where@5", "rename_table_or_column@6", "change_column_type@7"]);
  });

  it("does not flag the safe versions", () => {
    expect(rules(`ALTER TABLE a ADD COLUMN b text;\nALTER TABLE a DROP CONSTRAINT a_pkey;\nALTER TABLE a ALTER COLUMN b DROP DEFAULT;\nDELETE FROM sessions WHERE expires < now();\nUPDATE a SET b = 1 WHERE id = 2;\nCREATE INDEX CONCURRENTLY i ON a(b);\nALTER TABLE a ADD COLUMN c int NOT NULL DEFAULT 0;\nALTER TABLE a ADD CONSTRAINT fk FOREIGN KEY (b) REFERENCES t(id) NOT VALID;`)).toEqual([]);
  });

  it("finds locking statements for PostgreSQL only where they lock", () => {
    expect(rules(`CREATE INDEX i ON a(b);\nCREATE UNIQUE INDEX u ON a(c);\nALTER TABLE a ADD COLUMN d int NOT NULL;\nALTER TABLE a ALTER COLUMN e SET NOT NULL;\nALTER TABLE a ADD CONSTRAINT c CHECK (x > 0);`))
      .toEqual(["index_without_concurrently@1", "index_without_concurrently@2", "add_not_null_column_without_default@3", "set_not_null@4", "constraint_without_not_valid@5"]);
    expect(rules("CREATE INDEX i ON a(b);", "mysql")).toEqual([]);
  });

  it("allows a destructive statement only with a reasoned marker on the line before", () => {
    expect(rules(`-- v19:allow-destructive table emptied and unused since release 41\nDROP TABLE legacy_audit;\nDROP TABLE other;`)).toEqual(["drop_table@2+allowed", "drop_table@3"]);
    expect(rules(`-- v19:allow-destructive\nDROP TABLE x;`)).toEqual(["drop_table@2"]);
  });

  it("decides the check: V19 fails unmarked destructive SQL even if CI passed; locking fails only when blocked", () => {
    expect(evaluateMigrationResult({ reportedStatus: "passed", files: f("DROP TABLE a;"), dialect: "postgresql", blockLocking: false })).toMatchObject({ status: "failed", reason: "destructive_migration" });
    expect(evaluateMigrationResult({ reportedStatus: "passed", files: f("CREATE INDEX i ON a(b);"), dialect: "postgresql", blockLocking: false })).toMatchObject({ status: "passed", reason: null });
    expect(evaluateMigrationResult({ reportedStatus: "passed", files: f("CREATE INDEX i ON a(b);"), dialect: "postgresql", blockLocking: true })).toMatchObject({ status: "failed", reason: "locking_migration" });
    expect(evaluateMigrationResult({ reportedStatus: "passed", files: [], dialect: "postgresql", blockLocking: true })).toMatchObject({ status: "passed" });
    expect(evaluateMigrationResult({ reportedStatus: "passed", files: null, dialect: "postgresql", blockLocking: false })).toMatchObject({ status: "error", reason: "migrations_missing" });
    expect(evaluateMigrationResult({ reportedStatus: "failed", files: f("SELECT 1;"), dialect: "postgresql", blockLocking: false })).toMatchObject({ status: "failed", reason: null });
  });
  it("does not flag locking on tables the same release creates (they are empty)", () => {
    expect(rules(`CREATE TABLE "Run" (id text);\nCREATE INDEX "Run_id" ON "Run"(id);\nALTER TABLE "Run" ADD CONSTRAINT c CHECK (id <> '');\nCREATE INDEX old_i ON "Old"(x);`)).toEqual(["index_without_concurrently@4"]);
  });
});
