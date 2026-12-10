import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { backupCovers, classifyMigration, classifyStatement, planUpgrade, statements } from "../../../deploy/self-hosted/migrationSafety.mjs";
import { prismaDatabaseUrl } from "../../../deploy/self-hosted/migrate.mjs";

const kind = (sql: string) => classifyMigration("m", sql).kind;

describe("classifying migration SQL for rolling upgrades", () => {
  it("adding is online", () => {
    expect(kind(`CREATE TABLE "A" ("id" TEXT PRIMARY KEY); CREATE INDEX "A_x" ON "A"("id");`)).toBe("online");
    expect(kind(`ALTER TABLE "User" ADD COLUMN "nick" TEXT;`)).toBe("online");
    expect(kind(`ALTER TABLE "User" ADD COLUMN "n" INTEGER NOT NULL DEFAULT 0;`)).toBe("online");
    expect(kind(`CREATE INDEX CONCURRENTLY "U_x" ON "User"("email");`)).toBe("online");
    expect(kind(`ALTER TABLE "User" ADD CONSTRAINT "c" CHECK ("n" >= 0) NOT VALID;`)).toBe("online");
    expect(kind(`ALTER TYPE "Role" ADD VALUE 'auditor';`)).toBe("online");
    expect(kind(`ALTER TABLE "User" DROP CONSTRAINT "old_check";`)).toBe("online");
  });
  it("indexes and checked constraints on existing tables lock writes", () => {
    expect(kind(`CREATE INDEX "U_x" ON "User"("email");`)).toBe("locking");
    expect(kind(`CREATE UNIQUE INDEX "U_x" ON "public"."User"("email");`)).toBe("locking");
    expect(kind(`ALTER TABLE "User" ADD CONSTRAINT "f" FOREIGN KEY ("orgId") REFERENCES "Org"("id");`)).toBe("locking");
  });
  it("removing, renaming and tightening break the running version", () => {
    for (const sql of [
      `DROP TABLE "Old";`,
      `ALTER TABLE "User" DROP COLUMN "name";`,
      `ALTER TABLE "User" RENAME COLUMN "name" TO "fullName";`,
      `ALTER TABLE "User" RENAME TO "Person";`,
      `ALTER TABLE "User" ALTER COLUMN "age" SET DATA TYPE BIGINT;`,
      `ALTER TABLE "User" ALTER COLUMN "age" TYPE BIGINT;`,
      `ALTER TABLE "User" ALTER COLUMN "email" SET NOT NULL;`,
      `ALTER TABLE "User" ADD COLUMN "tenant" TEXT NOT NULL;`,
      `ALTER TABLE "User" ADD COLUMN "a" TEXT, DROP COLUMN "b";`,
      `TRUNCATE "Cache";`,
      `DELETE FROM "Cache";`,
      `DROP TYPE "Old";`,
    ]) expect(kind(sql), sql).toBe("breaking");
  });
  it("a required column on a table made in the same migration is fine", () => {
    expect(kind(`CREATE TABLE "N" ("id" TEXT); ALTER TABLE "N" ADD COLUMN "x" TEXT NOT NULL; CREATE INDEX "N_x" ON "N"("x");`)).toBe("online");
  });
  it("IS NOT NULL inside a check is not a required column", () => {
    expect(kind(`ALTER TABLE "A" ADD COLUMN "p" TEXT, ADD CONSTRAINT "c" CHECK ("p" IS NOT NULL) NOT VALID;`)).toBe("online");
  });
  it("ignores comments and function bodies", () => {
    expect(statements(`-- DROP TABLE x\nCREATE FUNCTION f() RETURNS trigger AS $$ BEGIN DELETE FROM "A"; END $$ LANGUAGE plpgsql;`)).toHaveLength(1);
    expect(kind(`/* DROP TABLE "x" */ CREATE FUNCTION f() RETURNS trigger AS $body$ BEGIN DROP TABLE "A"; END $body$ LANGUAGE plpgsql;`)).toBe("online");
    expect(classifyStatement(`SELECT 1`).kind).toBe("online");
  });
  it("names the worst statement and keeps breaking over locking", () => {
    const m = classifyMigration("m", `CREATE INDEX "a" ON "User"("x"); ALTER TABLE "User" DROP COLUMN "y";`);
    expect(m.kind).toBe("breaking");
    expect(m.findings.map((f: { kind: string }) => f.kind)).toEqual(["locking", "breaking"]);
  });
  it("almost every real V19 migration is safe for a rolling upgrade", () => {
    const dir = "prisma/migrations";
    const names = readdirSync(dir, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);
    const breaking = names.filter((n) => classifyMigration(n, readFileSync(`${dir}/${n}/migration.sql`, "utf8")).kind === "breaking");
    // Known and already applied everywhere; a new breaking migration must be a deliberate choice
    // (maintenance upgrade or V19_ALLOW_BREAKING_MIGRATIONS), so this list only grows on purpose.
    expect(breaking).toEqual(["20261014190000_verified_ai_credit_fulfillment"]);
  });
});

describe("planning an upgrade", () => {
  const sql: Record<string, string> = { a: `CREATE TABLE "A" ("id" TEXT);`, b: `ALTER TABLE "User" DROP COLUMN "x";`, c: `CREATE INDEX "i" ON "User"("y");` };
  const readSql = (n: string) => sql[n];
  it("up to date", () => expect(planUpgrade({ applied: ["a"], local: ["a"], readSql }).verdict).toBe("up_to_date"));
  it("online goes ahead; locking goes ahead with a note", () => {
    const p = planUpgrade({ applied: [], local: ["a", "c"], readSql });
    expect(p.verdict).toBe("go");
    expect(p.pending).toEqual(["a", "c"]);
    expect(p.reasons.join()).toMatch(/CONCURRENTLY/);
  });
  it("breaking is refused in rolling mode, allowed when named or in maintenance", () => {
    expect(planUpgrade({ applied: ["a"], local: ["a", "b"], readSql }).verdict).toBe("refuse_breaking");
    expect(planUpgrade({ applied: ["a"], local: ["a", "b"], readSql, allowBreaking: ["b"] }).verdict).toBe("go");
    expect(planUpgrade({ applied: ["a"], local: ["a", "b"], readSql, mode: "maintenance" }).verdict).toBe("go");
  });
  it("a database from a newer version is never downgraded", () => {
    const p = planUpgrade({ applied: ["a", "z"], local: ["a", "b"], readSql, mode: "maintenance" });
    expect(p.verdict).toBe("refuse_downgrade");
    expect(p.newer).toEqual(["z"]);
  });
  it("an unknown mode is refused", () => expect(planUpgrade({ applied: [], local: ["a"], readSql, mode: "fast" }).verdict).toBe("refuse_mode"));
});

describe("the backup an upgrade requires", () => {
  const manifest = { format: "v19.backup/1", createdAt: "2026-12-09T10:00:00Z", sha256: "abc", migrationHead: "m2", migrationCount: 2 };
  const base = { manifest, fileSha256: "abc", appliedHead: "m2", appliedCount: 2, nowMs: Date.parse("2026-12-09T10:30:00Z") };
  it("covers when intact, recent and of this state", () => expect(backupCovers(base).ok).toBe(true));
  it("refuses missing, old, tampered or other-state backups", () => {
    expect(backupCovers({ ...base, manifest: null }).reason).toBe("no backup found");
    expect(backupCovers({ ...base, nowMs: Date.parse("2026-12-09T13:00:00Z") }).reason).toMatch(/minutes old/);
    expect(backupCovers({ ...base, fileSha256: "xyz" }).reason).toMatch(/SHA-256/);
    expect(backupCovers({ ...base, appliedCount: 3 }).reason).toMatch(/different database state/);
    expect(backupCovers({ ...base, manifest: { ...manifest, format: "x" } }).ok).toBe(false);
  });
});

describe("Prisma's URL with a private database CA", () => {
  it("passes the CA as strict verification and leaves other URLs alone", () => {
    const u = new URL(prismaDatabaseUrl("postgresql://v:p@db.ns.svc:5432/v19?sslmode=verify-full", "/etc/ca.crt"));
    expect(u.searchParams.get("sslmode")).toBe("require");
    expect(u.searchParams.get("sslcert")).toBe("/etc/ca.crt");
    expect(u.searchParams.get("sslaccept")).toBe("strict");
    expect(prismaDatabaseUrl("postgresql://v:p@127.0.0.1/v19", undefined)).toBe("postgresql://v:p@127.0.0.1/v19");
  });
});
