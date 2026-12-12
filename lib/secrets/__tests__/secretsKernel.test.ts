import { describe, expect, it } from "vitest";
import {
  unusedDays, leakStatus, checkLeakNote,
  checkReason, checkRotateEveryDays, consumersOf, describeSecretChange, governingEnvironment, maskSecretValues,
  reminderDue, rotationComplete, rotationState, secretChangeContent, secretsEnabled, valuesReusedAcrossTiers,
} from "../secretsKernel";

// Synthetic placeholders only. No real secret value appears in these tests.
const DAY = 86_400_000;
const now = new Date("2026-12-06T12:00:00Z");
const envs = [
  { id: "env_dev", slug: "dev", name: "Development", tier: "dev" },
  { id: "env_prod", slug: "prod", name: "Production", tier: "prod" },
];

describe("secretsEnabled", () => {
  it("is on unless V19_SECRETS=off", () => {
    expect(secretsEnabled({})).toBe(true);
    expect(secretsEnabled({ V19_SECRETS: "on" })).toBe(true);
    expect(secretsEnabled({ V19_SECRETS: " OFF " })).toBe(false);
  });
});

describe("governingEnvironment", () => {
  it("uses the secret's own environment", () => {
    expect(governingEnvironment(envs, "env_dev")?.slug).toBe("dev");
    expect(governingEnvironment(envs, "env_missing")).toBeNull();
  });
  it("governs a workspace-wide secret by production first", () => {
    expect(governingEnvironment(envs, "")?.slug).toBe("prod");
    expect(governingEnvironment([envs[0]], "")?.slug).toBe("dev");
    expect(governingEnvironment([], "")).toBeNull();
  });
});

describe("secretChangeContent", () => {
  it("never carries a value and restores hash to the same content", () => {
    const set = secretChangeContent({ name: "db_password", environmentSlug: "prod", action: "set", fingerprint: "fp_abc" });
    const restore = secretChangeContent({ name: "db_password", environmentSlug: "prod", action: "rollback", fingerprint: "fp_abc" });
    expect(set).toBe(restore);
    expect(set).not.toContain("placeholder");
    expect(secretChangeContent({ name: "db_password", environmentSlug: "prod", action: "delete", fingerprint: "fp_abc" })).toContain("\"delete\":true");
  });
});

describe("checks", () => {
  it("requires a real reason", () => {
    expect(checkReason("rotate")).toEqual({ ok: false, error: "reason_required" });
    expect(checkReason("  quarterly rotation  ")).toEqual({ ok: true, value: "quarterly rotation" });
  });
  it("accepts rotation days 1-730 or none", () => {
    expect(checkRotateEveryDays("")).toEqual({ ok: true, value: null });
    expect(checkRotateEveryDays("90")).toEqual({ ok: true, value: 90 });
    expect(checkRotateEveryDays(731).ok).toBe(false);
    expect(checkRotateEveryDays(1.5).ok).toBe(false);
  });
});

describe("rotation", () => {
  const createdAt = new Date(now.getTime() - 100 * DAY);
  it("reports no policy, ok, due soon and overdue", () => {
    expect(rotationState({ rotatedAt: null, createdAt, rotateEveryDays: null }, now).status).toBe("no_policy");
    expect(rotationState({ rotatedAt: null, createdAt, rotateEveryDays: 200 }, now).status).toBe("ok");
    expect(rotationState({ rotatedAt: null, createdAt, rotateEveryDays: 103 }, now).status).toBe("due_soon");
    expect(rotationState({ rotatedAt: null, createdAt, rotateEveryDays: 90 }, now).status).toBe("overdue");
    expect(rotationState({ rotatedAt: new Date(now.getTime() - DAY), createdAt, rotateEveryDays: 90 }, now).status).toBe("ok");
  });
  it("sends one reminder per due date", () => {
    const base = { rotatedAt: null, createdAt, rotateEveryDays: 90 };
    expect(reminderDue({ ...base, lastReminderAt: null }, now)).toBe(true);
    expect(reminderDue({ ...base, lastReminderAt: new Date(now.getTime() - DAY) }, now)).toBe(false);
    expect(reminderDue({ ...base, lastReminderAt: new Date(now.getTime() - 50 * DAY) }, now)).toBe(true);
  });
});

describe("consumers", () => {
  const use = (key: string, version: number, daysAgo: number) => ({ consumerKind: "hosting", consumerKey: key, consumerLabel: key, consumerId: `run_${key}_${version}`, version, createdAt: new Date(now.getTime() - daysAgo * DAY) });
  it("keeps each workload's latest read and flags old versions", () => {
    const list = consumersOf([use("api", 1, 5), use("api", 2, 1), use("worker", 1, 2), use("old", 1, 40)], 2, now);
    expect(list.map((c) => [c.consumerKey, c.version, c.current])).toEqual([["api", 2, true], ["worker", 1, false]]);
    expect(rotationComplete(list)).toBe(false);
    expect(rotationComplete(list.filter((c) => c.current))).toBe(true);
  });
});

describe("valuesReusedAcrossTiers", () => {
  it("finds production values also used outside production", () => {
    const tier = (id: string) => envs.find((e) => e.id === id)?.tier ?? null;
    const rows = [
      { name: "db_password", environmentId: "env_prod", fingerprint: "fp_1" },
      { name: "db_password", environmentId: "env_dev", fingerprint: "fp_1" },
      { name: "api_key", environmentId: "env_prod", fingerprint: "fp_2" },
      { name: "api_key", environmentId: "env_dev", fingerprint: "fp_3" },
      { name: "shared", environmentId: "", fingerprint: "fp_2" },
    ];
    expect(valuesReusedAcrossTiers(rows, tier)).toEqual(["db_password"]);
  });
});

describe("describeSecretChange and masking", () => {
  it("describes without values", () => {
    expect(describeSecretChange({ action: "rollback", name: "db_password", scope: "Production", rollbackToVersion: 2, reason: "bad rotation rolled back" }))
      .toBe("Restore secret db_password to version 2 (Production): bad rotation rolled back");
    expect(describeSecretChange({ action: "delete", name: "x", scope: "all", fingerprint: "fp_1", reason: "no longer used" })).not.toContain("fp_1");
  });
  it("masks longest values first and leaves short ones", () => {
    const a = "placeholder-a", b = "placeholder-a-longer";
    expect(maskSecretValues(`token=${b} other=${a} pin=abc`, [a, b, "abc"])).toBe("token=*** other=*** pin=abc");
  });
});

describe("unusedDays", () => {
  const now = new Date("2026-12-12T00:00:00Z");
  const daysAgo = (n: number) => new Date(now.getTime() - n * 86_400_000);
  it("is null while a workload used it in the window, or the secret is younger than the window", () => {
    expect(unusedDays({ createdAt: daysAgo(200), lastReadAt: daysAgo(100), recentConsumers: 1 }, now)).toBeNull();
    expect(unusedDays({ createdAt: daysAgo(10), lastReadAt: null, recentConsumers: 0 }, now)).toBeNull();
    expect(unusedDays({ createdAt: daysAgo(200), lastReadAt: daysAgo(29), recentConsumers: 0 }, now)).toBeNull();
  });
  it("counts from the last read, or from creation when never read", () => {
    expect(unusedDays({ createdAt: daysAgo(200), lastReadAt: daysAgo(45), recentConsumers: 0 }, now)).toBe(45);
    expect(unusedDays({ createdAt: daysAgo(30), lastReadAt: null, recentConsumers: 0 }, now)).toBe(30);
  });
});

describe("leakStatus", () => {
  it("is null when nothing was marked", () => {
    expect(leakStatus({ version: 3, leakedVersion: null }, [{ version: 1 }])).toBeNull();
  });
  it("is live while the current version is exposed, running while a workload holds one, then contained", () => {
    expect(leakStatus({ version: 2, leakedVersion: 2 }, [{ version: 2 }, { version: 1 }])).toEqual({ status: "live", exposedWorkloads: 2 });
    expect(leakStatus({ version: 3, leakedVersion: 2 }, [{ version: 2 }, { version: 3 }])).toEqual({ status: "running", exposedWorkloads: 1 });
    expect(leakStatus({ version: 3, leakedVersion: 2 }, [{ version: 3 }])).toEqual({ status: "contained", exposedWorkloads: 0 });
  });
  it("needs a note that says what happened", () => {
    expect(checkLeakNote("oops")).toEqual({ ok: false, error: "leak_note_required" });
    expect(checkLeakNote("  Pasted into a public issue  ")).toEqual({ ok: true, value: "Pasted into a public issue" });
  });
});
