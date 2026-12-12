import { describe, expect, it } from "vitest";
import { DEFAULT_PRE_DEPLOY_MINUTES, describePreDeploy, preDeployFor, preDeployJson, preDeployOf, validatePreDeploy } from "@/lib/hosting/hostingPreDeploy";
import { explainFailure } from "@/lib/hosting/hostingFailure";

describe("pre-deploy command setting", () => {
  it("reads what was saved and defaults the time limit", () => {
    expect(preDeployOf({ preDeploy: { command: " npx prisma migrate deploy ", timeoutMinutes: 5 } })).toEqual({ command: "npx prisma migrate deploy", timeoutMinutes: 5 });
    expect(preDeployOf({ preDeploy: { command: "migrate" } })).toEqual({ command: "migrate", timeoutMinutes: DEFAULT_PRE_DEPLOY_MINUTES });
    expect(preDeployOf({ preDeploy: { command: "migrate", timeoutMinutes: 99 } })?.timeoutMinutes).toBe(DEFAULT_PRE_DEPLOY_MINUTES);
  });

  it("is off when nothing (or nothing valid) is saved", () => {
    for (const r of [null, {}, [], { preDeploy: null }, { preDeploy: { command: "" } }, { preDeploy: { command: 4 } }, { preDeploy: { command: "a\u0000b" } }]) expect(preDeployOf(r)).toBeNull();
  });

  it("validates the form: empty switches it off, limits on length, characters and minutes", () => {
    expect(validatePreDeploy({ command: "  " })).toEqual({ ok: true, value: null });
    expect(validatePreDeploy({ command: null })).toEqual({ ok: true, value: null });
    expect(validatePreDeploy({ command: "npm run migrate", timeoutMinutes: 3 })).toEqual({ ok: true, value: { command: "npm run migrate", timeoutMinutes: 3 } });
    expect(validatePreDeploy({ command: "npm run migrate" })).toEqual({ ok: true, value: { command: "npm run migrate", timeoutMinutes: 10 } });
    expect(validatePreDeploy({ command: "a && \\\n b" }).ok).toBe(true);
    expect(validatePreDeploy({ command: "x".repeat(1001) })).toEqual({ ok: false, error: "pre_deploy_too_long" });
    expect(validatePreDeploy({ command: "echo \u001b[31m" })).toEqual({ ok: false, error: "pre_deploy_invalid" });
    expect(validatePreDeploy({ command: 5 })).toEqual({ ok: false, error: "pre_deploy_invalid" });
    expect(validatePreDeploy(null)).toEqual({ ok: false, error: "pre_deploy_invalid" });
    for (const m of [0, 31, 2.5, "x"]) expect(validatePreDeploy({ command: "m", timeoutMinutes: m })).toEqual({ ok: false, error: "pre_deploy_timeout_invalid" });
  });

  it("round-trips through the routing JSON", () => {
    const v = { command: "bin/migrate", timeoutMinutes: 7 };
    expect(preDeployOf(preDeployJson(v))).toEqual(v);
    expect(preDeployJson(null)).toEqual({});
  });

  it("goes only to releases, never to previews, uploads or release addresses", () => {
    const p = { command: "bin/migrate", timeoutMinutes: 2 };
    expect(preDeployFor(p, "release")).toEqual({ command: "bin/migrate", timeoutSeconds: 120 });
    for (const kind of ["preview", "upload", "snapshot"]) expect(preDeployFor(p, kind)).toBeNull();
    expect(preDeployFor(null, "release")).toBeNull();
  });

  it("describes itself in one line", () => {
    expect(describePreDeploy(null)).toBe("runs nothing before a release takes traffic");
    expect(describePreDeploy({ command: "npx prisma migrate deploy", timeoutMinutes: 1 })).toBe('runs "npx prisma migrate deploy" before each release takes traffic (up to 1 minute)');
    expect(describePreDeploy({ command: "x".repeat(200), timeoutMinutes: 10 })).toContain("…");
  });
});

describe("explainFailure: pre-deploy command", () => {
  const base = { port: 3000, healthPath: "/", buildMode: "auto" };
  it("names a failed command, quotes its error and points at the setting", () => {
    const e = explainFailure({ ...base, reason: "pre-deploy command failed (exit code 1)", logTail: "Applying migration 20261201_init\nError: P3009 migrate found failed migrations in the target database\n" })!;
    expect(e.stage).toBe("pre_deploy");
    expect(e.cause).toBe("pre_deploy_failed");
    expect(e.title).toBe("The pre-deploy command failed (exit code 1)");
    expect(e.evidence).toBe("Error: P3009 migrate found failed migrations in the target database");
    expect(e.fix).toEqual({ action: "settings", field: "pre_deploy", label: "Check the pre-deploy command" });
    expect(e.detail).toContain("live one keeps serving");
  });

  it("names a command that ran past its time limit", () => {
    const e = explainFailure({ ...base, reason: "pre-deploy command ran past 10 minutes", logTail: "waiting for lock" })!;
    expect(e.cause).toBe("pre_deploy_timeout");
    expect(e.title).toBe("The pre-deploy command didn't finish within 10 minutes");
  });

  it("names a missing variable the migration needs (Prisma's wording too)", () => {
    const e = explainFailure({ ...base, reason: "pre-deploy command failed (exit code 1)", logTail: "error: Environment variable not found: DATABASE_URL.\n  -->  schema.prisma:7" })!;
    expect(e.stage).toBe("pre_deploy");
    expect(e.cause).toBe("missing_variable");
    expect(e.fix).toEqual({ action: "variables", label: "Add DATABASE_URL", variable: "DATABASE_URL" });
  });

  it("says when the command couldn't start at all", () => {
    const e = explainFailure({ ...base, reason: "pre-deploy command could not start: No such image" })!;
    expect(e.cause).toBe("pre_deploy_failed");
    expect(e.title).toBe("The pre-deploy command couldn't start");
    expect(e.evidence).toBe("pre-deploy command could not start: No such image");
  });
});
