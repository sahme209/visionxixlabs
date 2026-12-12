import { describe, expect, it } from "vitest";
import { flagStateAt, oneStepRestorable, pickRestorable, restoreReason, rollbackConfig, sameServed, type RollbackConfigInput, type RollbackConfigItem, restoreSummary, rollbackItemTitle, restoreWhoCan, ROLLBACK_ITEM_STATE_LABEL, rollbackMigrations, migrationLines, migrationsNeedAttention, rollbackLeavesLine, servingNoteFor } from "../rollbackConfigKernel";

const LIVE = new Date("2026-12-01T10:00:00Z");
const at = (h: number) => new Date(LIVE.getTime() + h * 3_600_000);
const SHA = "3f2a91c7d4e5b6a7c8d9e0f1a2b3c4d5e6f7a8b9";
const off = { enabled: false, onVariant: "on", offVariant: "off", rolloutPercent: 0 };
const on100 = { enabled: true, onVariant: "on", offVariant: "off", rolloutPercent: 100 };
const on25 = { enabled: true, onVariant: "on", offVariant: "off", rolloutPercent: 25 };

function input(over: Partial<RollbackConfigInput> = {}): RollbackConfigInput {
  return {
    target: { executionId: "ex1", commitSha: SHA, liveAt: LIVE, configRecorded: true, variablesRestored: true, referencedSecrets: [] },
    secretReads: [], secretsNow: [], secretsKept: [], flags: [], ...over,
  };
}

describe("rollbackConfig: secrets", () => {
  it("says code only when every secret is still at the version the target read", () => {
    const r = rollbackConfig(input({ secretReads: [{ name: "db_password", environmentId: "env1", version: 3, fingerprint: "fp_a" }], secretsNow: [{ name: "db_password", environmentId: "env1", version: 3, fingerprint: "fp_a" }] }));
    expect(r.verdict).toBe("code_only");
    expect(r.items).toEqual([]);
    expect(r.unchangedSecrets).toBe(1);
    expect(r.headline).toBe("No V19 secret or flag changed since 3f2a91c went live.");
    expect(r.variables).toBe("restored");
  });

  it("lists a rotated secret, restorable while its old value is kept", () => {
    const r = rollbackConfig(input({
      secretReads: [{ name: "db_password", environmentId: "env1", version: 3, fingerprint: "fp_a" }, { name: "db_password", environmentId: "env1", version: 3, fingerprint: "fp_a" }],
      secretsNow: [{ name: "db_password", environmentId: "env1", version: 5, fingerprint: "fp_c" }],
      secretsKept: [{ name: "db_password", environmentId: "env1", version: 3, restorable: true }],
    }));
    expect(r.verdict).toBe("config_changed");
    expect(r.items).toHaveLength(1);
    expect(r.items[0]).toMatchObject({ kind: "secret", id: "secret:env1:db_password", state: "changed", thenVersion: 3, nowVersion: 5, restorable: true });
    expect(r.headline).toBe("Rolling back to 3f2a91c redeploys its code, but 1 setting stays as it is now.");
  });

  it("is not restorable once the old value was purged, and says why", () => {
    const r = rollbackConfig(input({
      secretReads: [{ name: "api_key", environmentId: "", version: 1, fingerprint: "fp_a" }],
      secretsNow: [{ name: "api_key", environmentId: "", version: 2, fingerprint: "fp_b" }],
      secretsKept: [{ name: "api_key", environmentId: "", version: 1, restorable: false }],
    }));
    expect(r.items[0]).toMatchObject({ restorable: false, state: "changed" });
    expect((r.items[0] as { why: string }).why).toContain("no longer kept");
  });

  it("treats a same-fingerprint new version as unchanged (restored to the same value)", () => {
    const r = rollbackConfig(input({ secretReads: [{ name: "k", environmentId: "", version: 1, fingerprint: "fp_a" }], secretsNow: [{ name: "k", environmentId: "", version: 3, fingerprint: "fp_a" }] }));
    expect(r.verdict).toBe("code_only");
  });

  it("flags a deleted secret and a referenced secret with no recorded read", () => {
    const r = rollbackConfig(input({
      target: { executionId: "ex1", commitSha: SHA, liveAt: LIVE, configRecorded: true, variablesRestored: false, referencedSecrets: ["stripe_key", "gone"] },
      secretReads: [{ name: "gone", environmentId: "env1", version: 2, fingerprint: "fp_a" }],
    }));
    expect(r.items.map((i) => [i.id, i.state, i.restorable])).toEqual([["secret:env1:gone", "deleted", false], ["secret::stripe_key", "not_known", false]]);
    expect(r.verdict).toBe("config_changed");
    expect(r.variables).toBe("current");
  });

  it("is not known when the target recorded nothing at all", () => {
    const r = rollbackConfig(input({ target: { executionId: "ex1", commitSha: null, liveAt: LIVE, configRecorded: false, variablesRestored: false, referencedSecrets: [] } }));
    expect(r.verdict).toBe("not_known");
    expect(r.headline).toContain("isn't recorded");
  });
});

describe("rollbackConfig: flags", () => {
  it("uses the first change after the target went live", () => {
    const flag = { key: "new-checkout", name: "New checkout", current: on100, changes: [{ startedAt: at(-5), completedAt: at(-4), previousState: off }, { startedAt: at(2), completedAt: at(3), previousState: off }] };
    expect(flagStateAt(flag, LIVE)).toEqual({ state: "changed", then: off });
    const r = rollbackConfig(input({ flags: [flag] }));
    expect(r.items[0]).toMatchObject({ kind: "flag", id: "flag:new-checkout", state: "changed", then: off, now: on100, restorable: true });
    expect((r.items[0] as { why: string }).why).toBe("When 3f2a91c went live it was off (serves off); it is on for everyone (serves on) now, and the rollback leaves it that way.");
  });

  it("ignores flags with no change since, or changed and changed back", () => {
    const back = { key: "a", name: "A", current: off, changes: [{ startedAt: at(1), completedAt: at(1), previousState: off }, { startedAt: at(2), completedAt: at(2), previousState: on100 }] };
    const quiet = { key: "b", name: "B", current: on100, changes: [{ startedAt: at(-3), completedAt: at(-2), previousState: off }] };
    const r = rollbackConfig(input({ flags: [back, quiet] }));
    expect(r.items).toEqual([]);
    expect(r.unchangedFlags).toBe(2);
  });

  it("is not known when a rollout spanned the moment the target went live", () => {
    const flag = { key: "c", name: "C", current: on100, changes: [{ startedAt: at(-1), completedAt: at(1), previousState: off }, { startedAt: at(2), completedAt: null, previousState: on25 }] };
    expect(flagStateAt(flag, LIVE).state).toBe("not_known");
    const still = { key: "d", name: "D", current: on25, changes: [{ startedAt: at(-1), completedAt: null, previousState: off }] };
    expect(flagStateAt(still, LIVE).state).toBe("unchanged");
  });

  it("can't restore a partial rollout in one step", () => {
    expect(oneStepRestorable(on25)).toBe(false);
    expect(oneStepRestorable(off)).toBe(true);
    const flag = { key: "e", name: "E", current: off, changes: [{ startedAt: at(1), completedAt: at(1), previousState: on25 }] };
    expect(rollbackConfig(input({ flags: [flag] })).items[0]).toMatchObject({ restorable: false });
  });

  it("compares only the off variant when off", () => {
    expect(sameServed(off, { ...off, onVariant: "x", rolloutPercent: 7 })).toBe(true);
    expect(sameServed(on100, on25)).toBe(false);
  });
});

describe("pickRestorable and restoreReason", () => {
  it("keeps only restorable items the person picked", () => {
    const r = rollbackConfig(input({
      secretReads: [{ name: "a", environmentId: "", version: 1, fingerprint: "fp_1" }, { name: "b", environmentId: "", version: 1, fingerprint: "fp_1" }],
      secretsNow: [{ name: "a", environmentId: "", version: 2, fingerprint: "fp_2" }, { name: "b", environmentId: "", version: 2, fingerprint: "fp_2" }],
      secretsKept: [{ name: "a", environmentId: "", version: 1, restorable: true }, { name: "b", environmentId: "", version: 1, restorable: false }],
    }));
    expect(pickRestorable(r, ["secret::a", "secret::b", "nope", 7]).map((i) => i.id)).toEqual(["secret::a"]);
    expect(restoreReason(SHA)).toBe("Return to what 3f2a91c ran with, alongside rolling back to it.");
    expect(restoreReason(SHA).length).toBeGreaterThanOrEqual(10);
  });
});

describe("shared wording for desktop and cockpit", () => {
  it("sums up the restore requests V19 filed", () => {
    expect(restoreSummary([{ ok: true, status: "awaiting_approval" }, { ok: true, status: "applied" }, { ok: false, status: "refused", error: "flag_frozen" }]))
      .toBe("Asked to restore 2 of 3; 1 waiting for approval; 1 refused (flag_frozen).");
  });
  it("titles items by name and version only and says who can restore", () => {
    const secret = { kind: "secret", id: "secret:prod:DB", name: "DB", environmentSlug: "prod", state: "changed", thenVersion: 3, nowVersion: 5, restorable: true, why: "" } as unknown as RollbackConfigItem;
    expect(rollbackItemTitle(secret)).toBe("Secret DB: version 3 then, 5 now");
    expect(restoreWhoCan(secret)).toBe("An owner or admin can restore it.");
    const flag = { kind: "flag", id: "flag:x", key: "x", state: "not_known", then: null, now: { enabled: false, onVariant: "on", offVariant: "off", rolloutPercent: 0 }, restorable: false, why: "" } as unknown as RollbackConfigItem;
    expect(rollbackItemTitle(flag)).toBe("Flag x");
    expect(restoreWhoCan(flag)).toBe("An owner, admin or operator can change it back.");
    expect(ROLLBACK_ITEM_STATE_LABEL.not_known).toBe("Not known");
  });
});

describe("database migrations since the target", () => {
  const T = "a".repeat(40); const N = "b".repeat(40);
  const file = (path: string, sql: string) => ({ path, status: "added", patch: `@@ -0,0 +1 @@\n+${sql}` });

  it("names a dropped column as something the rollback won't undo", () => {
    const r = rollbackMigrations({ target: T, now: N, compare: { ok: true, behindBy: 0, truncated: false, files: [file("db/migrations/1_drop.sql", "ALTER TABLE users DROP COLUMN email;")] } });
    expect(r.state).toBe("read");
    expect(migrationsNeedAttention(r)).toBe(true);
    expect(r.sentence).toMatch(/^Roll back to aaaaaaa will not undo this/);
    expect(migrationLines(r)[0]).toBe("Removes users.email (db/migrations/1_drop.sql:1)");
  });

  it("says only what it read when no migration changed, and never 'safe'", () => {
    const r = rollbackMigrations({ target: T, now: N, compare: { ok: true, behindBy: 0, truncated: true, files: [{ path: "src/app.ts", status: "modified", patch: "+x" }] } });
    expect(r).toMatchObject({ state: "read", undo: null });
    expect(r.sentence).toContain("No database migration file changed between aaaaaaa and bbbbbbb");
    expect(r.sentence).toContain("may miss migrations");
    expect(r.sentence.toLowerCase()).not.toContain("safe");
    expect(migrationsNeedAttention(r)).toBe(false);
  });

  it("flags a diverged history and lists files it could not read", () => {
    const r = rollbackMigrations({ target: T, now: N, compare: { ok: true, behindBy: 3, truncated: false, files: [{ path: "db/migrate/20261201_add.rb", status: "added", patch: "+add_column" }] } });
    expect(r.sentence).toContain("bbbbbbb isn't built on aaaaaaa");
    expect(migrationLines(r)).toContain("Not checked: db/migrate/20261201_add.rb");
  });

  it("is not known without a target commit, a live commit or a readable compare", () => {
    expect(rollbackMigrations({ target: null, now: N, compare: null }).state).toBe("not_known");
    expect(rollbackMigrations({ target: T, now: null, compare: null }).state).toBe("not_known");
    const r = rollbackMigrations({ target: T, now: N, compare: { ok: false, note: "GitHub did not answer in time." } });
    expect(r).toMatchObject({ state: "not_known" });
    expect(r.sentence).toContain("GitHub did not answer in time.");
    expect(migrationLines(r)).toEqual([]);
  });

  it("says the target is what runs now when the commits match", () => {
    const r = rollbackMigrations({ target: T, now: T, compare: null });
    expect(r).toMatchObject({ state: "read", undo: null });
    expect(r.sentence).toContain("last deployed here");
  });
});

describe("the line for a rollback nobody confirmed on a screen", () => {
  const rotated = { secretReads: [{ name: "db_password", environmentId: "env1", version: 3, fingerprint: "fp_a" }], secretsNow: [{ name: "db_password", environmentId: "env1", version: 4, fingerprint: "fp_b" }], secretsKept: [] };
  const flag = { key: "new-checkout", name: "New checkout", current: on100, changes: [{ startedAt: at(1), completedAt: at(1), previousState: off }] };

  it("names the secrets and flags the rollback leaves, by name only", () => {
    const line = rollbackLeavesLine(rollbackConfig(input({ ...rotated, flags: [flag] })))!;
    expect(line).toBe("The rollback redeploys the code only; it leaves secret db_password and flag new-checkout as they are now.");
    expect(line).not.toMatch(/fp_|\bsafe\b/);
  });

  it("adds the database part only when it needs attention or is not known", () => {
    const report = rollbackConfig(input());
    expect(rollbackLeavesLine(report)).toBeNull();
    report.migrations = rollbackMigrations({ target: SHA, now: "b".repeat(40), compare: { ok: true, behindBy: 0, truncated: false, files: [{ path: "db/migrate/1_drop.rb", status: "added", patch: "+class X < ActiveRecord::Migration[7.1]\n+  def change\n+    remove_column :users, :email\n+  end\n+end" }] } });
    expect(rollbackLeavesLine(report)).toContain("Database: Roll back to 3f2a91c will not undo this: drops column email from users.");
    report.migrations = rollbackMigrations({ target: SHA, now: "b".repeat(40), compare: { ok: true, behindBy: 0, truncated: false, files: [] } });
    expect(rollbackLeavesLine(report)).toBeNull();
    report.migrations = rollbackMigrations({ target: SHA, now: null, compare: null });
    expect(rollbackLeavesLine(report)).toContain("Database: V19 has no record of what runs here now");
  });

  it("speaks about what is serving only on a mismatch", () => {
    expect(servingNoteFor(null)).toBeNull();
    expect(servingNoteFor({ service: "api", verdict: "matches", sentence: "x" })).toBeNull();
    expect(servingNoteFor({ service: "api", verdict: "not_known", sentence: "x" })).toBeNull();
    expect(servingNoteFor({ service: "api", verdict: "serving_previous", sentence: "V19 deployed A, but the service still answers B." })).toBe("api: V19 deployed A, but the service still answers B. This note starts from what V19 deployed, so it may not match what is really running.");
  });
});
