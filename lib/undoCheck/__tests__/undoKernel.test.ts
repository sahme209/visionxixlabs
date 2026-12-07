import { describe, expect, it } from "vitest";
import { addedText, checkUndo, classifyStatement, isMigrationPath, splitStatements } from "../undoKernel";

const patch = (sql: string) => `@@ -0,0 +1,${sql.split("\n").length} @@\n${sql.split("\n").map((l) => `+${l}`).join("\n")}`;
const BASE = "3f2a91c0ffee0000000000000000000000000000";

describe("Undo check", () => {
  it("knows which files are migrations", () => {
    expect(isMigrationPath("prisma/migrations/20261207_x/migration.sql")).toBe(true);
    expect(isMigrationPath("db/migrate/20261207_add_users.rb")).toBe(true);
    expect(isMigrationPath("src/main/resources/db/V12__drop_ref.sql")).toBe(true);
    expect(isMigrationPath("queries/report.sql")).toBe(false);
    expect(isMigrationPath("prisma/schema.prisma")).toBe(false);
    expect(isMigrationPath("lib/__tests__/migrations/fixture.sql")).toBe(false);
    expect(isMigrationPath("app/migrations.tsx")).toBe(false);
  });

  it("returns nothing when the diff has no migration", () => {
    expect(checkUndo({ files: [{ path: "app/page.tsx", patch: "+x" }], base: BASE })).toBeNull();
  });

  it("says plainly that Roll back won't undo a dropped column (the classic war story)", () => {
    const sql = `-- AlterTable\nALTER TABLE "Booking" ADD COLUMN "confirmation_code" TEXT;\nUPDATE "Booking" SET "confirmation_code" = "booking_ref";\nALTER TABLE "Booking" DROP COLUMN "booking_ref";`;
    const r = checkUndo({ files: [{ path: "prisma/migrations/20261207_rename/migration.sql", status: "added", patch: patch(sql) }], base: BASE })!;
    expect(r.verdict).toBe("old_code_breaks");
    expect(r.sentence).toBe("Roll back to 3f2a91c will not undo this: drops column booking_ref from Booking. Older code that reads or writes it will fail, and the data in it is gone.");
    expect(r.findings.map((f) => f.kind)).toEqual(["destroys", "rewrites"]);
    expect(r.findings[0]).toMatchObject({ object: "Booking.booking_ref", line: 4, saferWay: expect.stringContaining("later") });
    expect(r.counts.safe).toBe(1);
  });

  it("splits Prisma's combined ALTER TABLE actions", () => {
    const kinds = classifyStatement(`ALTER TABLE "User" DROP COLUMN "legacy", ADD COLUMN "plan" TEXT NOT NULL DEFAULT 'free', ADD COLUMN "region" TEXT NOT NULL`).map((c) => c.kind);
    expect(kinds).toEqual(["destroys", "safe", "tightens"]);
  });

  it("covers renames, type changes, required columns and rules", () => {
    const k = (s: string) => classifyStatement(s)[0].kind;
    expect(k(`ALTER TABLE "a" RENAME COLUMN "x" TO "y"`)).toBe("renames");
    expect(k(`ALTER TABLE a RENAME TO b`)).toBe("renames");
    expect(k("RENAME TABLE a TO b")).toBe("renames");
    expect(k(`ALTER TABLE "a" ALTER COLUMN "x" SET DATA TYPE INTEGER USING x::int`)).toBe("rewrites");
    expect(k("ALTER TABLE a MODIFY COLUMN x BIGINT")).toBe("rewrites");
    expect(k(`ALTER TABLE "a" ALTER COLUMN "x" SET NOT NULL`)).toBe("tightens");
    expect(k(`CREATE UNIQUE INDEX "a_email_key" ON "a"("email")`)).toBe("tightens");
    expect(k(`ALTER TABLE "a" ADD CONSTRAINT "a_fk" FOREIGN KEY ("b") REFERENCES "b"("id")`)).toBe("tightens");
    expect(k(`ALTER TABLE "a" ADD CONSTRAINT "a_chk" CHECK (x > 0) NOT VALID`)).toBe("safe");
    expect(k(`ALTER TABLE "a" ALTER COLUMN "x" DROP NOT NULL`)).toBe("safe");
    expect(k(`ALTER TABLE "a" DROP CONSTRAINT "a_fk"`)).toBe("safe");
    expect(k(`DROP INDEX "a_idx"`)).toBe("safe");
    expect(k(`CREATE TABLE "x" ("id" TEXT PRIMARY KEY)`)).toBe("safe");
    expect(k(`ALTER TYPE "Role" ADD VALUE 'auditor'`)).toBe("safe");
    expect(k("DELETE FROM sessions")).toBe("destroys");
    expect(classifyStatement("DELETE FROM sessions")[0].why).toContain("there is no WHERE");
    expect(k("TRUNCATE audit")).toBe("destroys");
    expect(k("DROP TABLE IF EXISTS a, b CASCADE")).toBe("destroys");
    expect(classifyStatement("DROP TABLE IF EXISTS a, b CASCADE")[0].object).toBe("a, b");
    expect(k("CREATE OR REPLACE VIEW v AS SELECT 1")).toBe("unknown");
    expect(k("MERGE INTO a USING b ON true")).toBe("unknown");
  });

  it("ignores comments and does not split inside function bodies or strings", () => {
    const sql = `/* header; with a semicolon */\nCREATE FUNCTION f() RETURNS trigger AS $$ BEGIN DELETE FROM x; RETURN NEW; END $$ LANGUAGE plpgsql;\n-- DROP TABLE nope;\nINSERT INTO t VALUES ('a;b');`;
    const parts = splitStatements(sql);
    expect(parts).toHaveLength(2);
    expect(parts[0].line).toBe(2);
    expect(parts[1]).toMatchObject({ text: "INSERT INTO t VALUES ('a;b')", line: 4 });
    expect(checkUndo({ files: [{ path: "migrations/1.sql", patch: patch(sql) }], base: BASE })!.verdict).toBe("additive");
  });

  it("only calls it additive with the honest limit, never 'safe'", () => {
    const r = checkUndo({ files: [{ path: "prisma/migrations/1/migration.sql", status: "added", patch: patch(`CREATE TABLE "T" ("id" TEXT);\nCREATE INDEX "t_i" ON "T"("id");`) }], base: BASE })!;
    expect(r.verdict).toBe("additive");
    expect(r.sentence).toBe("The migrations only add things (2 statements), so 3f2a91c should still run against the new schema. V19 read the SQL; it did not run it.");
    expect(r.sentence.toLowerCase()).not.toContain("safe");
  });

  it("never counts what it could not read as harmless", () => {
    const r = checkUndo({ files: [
      { path: "db/migrate/20261207_drop.rb", patch: "+remove_column :users, :ref" },
      { path: "prisma/migrations/2/migration.sql", patch: null },
    ], base: BASE })!;
    expect(r.verdict).toBe("not_checked");
    expect(r.files.every((f) => f.state === "not_checked")).toBe(true);
    expect(r.sentence).toContain("could not read 2 migration files");
    const mixed = checkUndo({ files: [{ path: "migrations/3.sql", patch: patch("CREATE TABLE a (id int);\nMERGE INTO a USING b ON true;") }], base: BASE })!;
    expect(mixed.verdict).toBe("unclear");
    expect(mixed.sentence).toContain("1 statement");
  });

  it("adds the unread parts to a serious verdict instead of hiding them", () => {
    const r = checkUndo({ files: [
      { path: "migrations/4.sql", patch: patch("UPDATE a SET b = 1;") },
      { path: "migrations/5.py", patch: "+op.drop_column('a','c')" },
    ], base: null })!;
    expect(r.verdict).toBe("data_stays_changed");
    expect(r.sentence).toBe("Rolling back to the live commit brings back the code, not the data: rewrites rows in a. Rolling back the code leaves them as changed. V19 could not read 1 part; check by hand.");
  });

  it("flags an edited migration that databases already ran", () => {
    const p = `@@ -1,2 +1,2 @@\n CREATE TABLE a (id int);\n-ALTER TABLE a ADD COLUMN b int;\n+ALTER TABLE a ADD COLUMN b bigint;`;
    expect(addedText(p)).toEqual({ text: "ALTER TABLE a ADD COLUMN b bigint;", edited: true });
    const r = checkUndo({ files: [{ path: "migrations/6.sql", status: "modified", patch: p }], base: BASE })!;
    expect(r.files[0].edited).toBe(true);
    expect(r.sentence).toContain("An already-applied migration was edited too.");
  });

  it("ignores removed migration files and keeps the most serious finding first", () => {
    const r = checkUndo({ files: [
      { path: "migrations/old.sql", status: "removed", patch: "-DROP TABLE x;" },
      { path: "migrations/7.sql", patch: patch(`ALTER TABLE "a" ALTER COLUMN "x" SET NOT NULL;\nALTER TABLE "a" RENAME COLUMN "y" TO "z";`) },
    ], base: BASE })!;
    expect(r.files).toHaveLength(1);
    expect(r.findings.map((f) => f.kind)).toEqual(["renames", "tightens"]);
    expect(r.sentence).toBe("Roll back to 3f2a91c will not undo this: renames a.y to z. Older code still uses the old name.");
  });
});
