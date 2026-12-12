import { beforeEach, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  prisma: {
    deploymentExecution: { findFirst: vi.fn() }, environment: { findFirst: vi.fn() }, secretUse: { findMany: vi.fn() },
    releaseSecret: { findMany: vi.fn() }, secretVersion: { findMany: vi.fn() }, v19Flag: { findMany: vi.fn() },
    v19FlagState: { findMany: vi.fn() }, v19FlagFlip: { findMany: vi.fn() },
  },
  secret: vi.fn(), flip: vi.fn(), audit: vi.fn(), compare: vi.fn(), serving: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => ({ prisma: m.prisma }));
vi.mock("@/lib/releaseops/auditEventResponder", () => ({ appendAuditEvent: m.audit }));
vi.mock("@/lib/secrets/secretsStore", () => ({ requestSecretChange: m.secret }));
vi.mock("@/lib/flags/v19/flagStore", () => ({ requestFlip: m.flip }));
vi.mock("@/lib/promotionDiff/promotionDiffRead", () => ({ compareCommits: m.compare }));
vi.mock("@/lib/watch/liveTruthStore", () => ({ servingNow: m.serving }));

import { noteUnattendedRollback, readRollbackConfig, requestRestores } from "../rollbackConfigStore";

const LIVE = new Date("2026-12-01T10:00:00Z");
const SHA = "3f2a91c7d4e5b6a7c8d9e0f1a2b3c4d5e6f7a8b9";

beforeEach(() => {
  vi.clearAllMocks();
  m.serving.mockResolvedValue(null);
  m.prisma.deploymentExecution.findFirst.mockResolvedValue({ id: "ex1", environmentId: "env1", sourceCommitSha: SHA, deployMode: "workflow", configSnapshot: [["DB_PASSWORD", "secret://v19/db_password"]], completedAt: LIVE, createdAt: LIVE });
  m.prisma.environment.findFirst.mockResolvedValue({ id: "env1", slug: "prod", tags: ["workflow-variables:on"] });
  m.prisma.secretUse.findMany.mockResolvedValue([{ name: "db_password", environmentId: "env1", version: 3, fingerprint: "fp_a" }]);
  m.prisma.releaseSecret.findMany.mockResolvedValue([{ name: "db_password", environmentId: "env1", version: 4, fingerprint: "fp_b" }]);
  m.prisma.secretVersion.findMany.mockResolvedValue([{ name: "db_password", environmentId: "env1", version: 3, ciphertext: "x" }]);
  m.prisma.v19Flag.findMany.mockResolvedValue([{ id: "f1", key: "new-checkout", name: "New checkout", defaultOnVariant: "on", defaultOffVariant: "off" }]);
  m.prisma.v19FlagState.findMany.mockResolvedValue([{ flagId: "f1", enabled: true, onVariant: "on", offVariant: "off", rolloutPercent: 100 }]);
  m.prisma.v19FlagFlip.findMany.mockResolvedValue([{ flagId: "f1", startedAt: new Date(LIVE.getTime() + 3_600_000), completedAt: new Date(LIVE.getTime() + 3_600_000), previousState: { enabled: false, onVariant: "on", offVariant: "off", rolloutPercent: 0 } }]);
});

it("reads only the workspace's execution and builds the report", async () => {
  const r = await readRollbackConfig("org1", "ex1");
  expect(m.prisma.deploymentExecution.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { id: "ex1", organizationId: "org1" } }));
  expect(m.prisma.secretUse.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { organizationId: "org1", consumerId: "ex1" } }));
  if (!r.ok) throw new Error("expected ok");
  expect(r.report.verdict).toBe("config_changed");
  expect(r.report.variables).toBe("restored");
  expect(r.report.items.map((i) => [i.id, i.restorable])).toEqual([["secret:env1:db_password", true], ["flag:new-checkout", true]]);
});

it("refuses an execution from another workspace", async () => {
  m.prisma.deploymentExecution.findFirst.mockResolvedValue(null);
  expect(await readRollbackConfig("org2", "ex1")).toEqual({ ok: false, error: "execution_not_found" });
});

it("files governed restore requests and audits them", async () => {
  m.secret.mockResolvedValue({ ok: true, value: { status: "awaiting_approval" } });
  m.flip.mockResolvedValue({ ok: false, status: 403, error: "flag_change_role_required" });
  const r = await requestRestores({ organizationId: "org1", userId: "u1", canManageSecrets: true, canChangeFlags: false }, "ex1", ["secret:env1:db_password", "flag:new-checkout"]);
  expect(r).toEqual({ ok: true, outcomes: [{ id: "secret:env1:db_password", ok: true, status: "awaiting_approval" }, { id: "flag:new-checkout", ok: false, status: "refused", error: "flag_change_role_required" }] });
  expect(m.secret).toHaveBeenCalledWith({ organizationId: "org1", userId: "u1", canManage: true }, { action: "rollback", name: "db_password", environmentId: "env1", rollbackToVersion: 3, reason: "Return to what 3f2a91c ran with, alongside rolling back to it." });
  expect(m.flip).toHaveBeenCalledWith({ organizationId: "org1", userId: "u1", canChange: false }, expect.objectContaining({ flagKey: "new-checkout", environment: "prod", enabled: false, offVariant: "off", steps: [100] }));
  expect(m.audit).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ kind: "rollback_config.restore_requested", subjectId: "ex1", outcome: "rejected" }));
});

it("says nothing to restore when nothing picked is restorable", async () => {
  expect(await requestRestores({ organizationId: "org1", userId: "u1", canManageSecrets: true, canChangeFlags: true }, "ex1", ["nope"])).toEqual({ ok: false, error: "nothing_to_restore" });
  expect(m.secret).not.toHaveBeenCalled();
});

const NOW = "9".repeat(40);
const target = { id: "ex1", environmentId: "env1", repositoryFullName: "acme/web", sourceCommitSha: SHA, deployMode: "workflow", configSnapshot: null, completedAt: LIVE, createdAt: LIVE };

it("reads the migrations since the target only when asked, from the last V19 deploy here", async () => {
  m.prisma.deploymentExecution.findFirst.mockResolvedValueOnce(target).mockResolvedValueOnce({ sourceCommitSha: NOW });
  m.compare.mockResolvedValue({ ok: true, aheadBy: 2, behindBy: 0, commits: [], truncated: false, files: [{ path: "db/migrations/0042_drop.sql", status: "added", patch: "@@ -0,0 +1 @@\n+ALTER TABLE users DROP COLUMN email;" }] });
  const r = await readRollbackConfig("org1", "ex1", { migrations: true });
  if (!r.ok) throw new Error("expected ok");
  expect(m.prisma.deploymentExecution.findFirst).toHaveBeenLastCalledWith(expect.objectContaining({ where: expect.objectContaining({ organizationId: "org1", environmentId: "env1", status: "completed", conclusion: "success" }) }));
  expect(m.compare).toHaveBeenCalledWith("org1", "acme/web", SHA, NOW);
  expect(r.report.migrations).toMatchObject({ state: "read", base: SHA, head: NOW });
  expect(r.report.migrations?.state === "read" && r.report.migrations.undo?.verdict).toBe("old_code_breaks");

  vi.clearAllMocks();
  m.prisma.deploymentExecution.findFirst.mockResolvedValue(target);
  const plain = await readRollbackConfig("org1", "ex1");
  if (!plain.ok) throw new Error("expected ok");
  expect(plain.report.migrations).toBeUndefined();
  expect(m.compare).not.toHaveBeenCalled();
});

it("says not known when GitHub can't compare, and never asks GitHub for a non-GitHub repository", async () => {
  m.prisma.deploymentExecution.findFirst.mockResolvedValueOnce(target).mockResolvedValueOnce({ sourceCommitSha: NOW });
  m.compare.mockResolvedValue({ ok: false, note: "GitHub isn't connected for this repository." });
  const r = await readRollbackConfig("org1", "ex1", { migrations: true });
  if (!r.ok) throw new Error("expected ok");
  expect(r.report.migrations).toMatchObject({ state: "not_known" });
  expect(r.report.migrations?.sentence).toContain("GitHub isn't connected");

  m.compare.mockClear();
  m.prisma.deploymentExecution.findFirst.mockResolvedValueOnce({ ...target, repositoryFullName: "forgejo:acme/web" });
  const other = await readRollbackConfig("org1", "ex1", { migrations: true });
  if (!other.ok) throw new Error("expected ok");
  expect(other.report.migrations?.state).toBe("not_known");
  expect(m.compare).not.toHaveBeenCalled();
});

it("says when the service answers another commit than V19 deployed, and nothing when Live truth can't be read", async () => {
  m.prisma.deploymentExecution.findFirst.mockResolvedValue({ id: "ex1", environmentId: "env1", repositoryFullName: "acme/web", sourceCommitSha: SHA, deployMode: "workflow", configSnapshot: null, completedAt: LIVE, createdAt: LIVE });
  m.serving.mockResolvedValue({ service: "api", truth: { verdict: "serving_other", sentence: "V19 deployed 3f2a91c, but the service answers 9b1c2d3." } });
  const r = await readRollbackConfig("org1", "ex1", { migrations: true });
  if (!r.ok) throw new Error("expected ok");
  expect(m.serving).toHaveBeenCalledWith("org1", "env1", "acme/web");
  expect(r.report.servingNote).toContain("api: V19 deployed 3f2a91c, but the service answers 9b1c2d3.");
  m.serving.mockRejectedValue(new Error("down"));
  const quiet = await readRollbackConfig("org1", "ex1", { migrations: true });
  if (!quiet.ok) throw new Error("expected ok");
  expect(quiet.report.servingNote).toBeUndefined();
});

it("writes down what an unattended rollback leaves, names only, and records nothing when it can't read", async () => {
  const line = await noteUnattendedRollback({ organizationId: "org1", targetExecutionId: "ex1", rollbackExecutionId: "ex9", by: "v19_watch", actorUserId: "u1" });
  expect(line).toContain("it leaves secret db_password and flag new-checkout as they are now");
  const event = m.audit.mock.calls[0][1];
  expect(event).toMatchObject({ organizationId: "org1", kind: "rollback_config.noted", subjectId: "ex9", actorUserId: "u1" });
  expect(JSON.stringify(event)).not.toMatch(/fp_a|fp_b|ciphertext/);
  expect(event.detailJson.by).toBe("v19_watch");

  m.audit.mockClear();
  m.prisma.deploymentExecution.findFirst.mockRejectedValue(new Error("db down"));
  expect(await noteUnattendedRollback({ organizationId: "org1", targetExecutionId: "ex1", rollbackExecutionId: null, by: "v19_watch" })).toBeNull();
  expect(m.audit).not.toHaveBeenCalled();
});
