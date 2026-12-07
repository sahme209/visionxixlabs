import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  deployApprovalRequest: { findFirst: vi.fn() },
  agentGatewayRequest: { findFirst: vi.fn(), findMany: vi.fn() },
  environment: { findFirst: vi.fn() },
  hostingTarget: { findMany: vi.fn() },
  hostingApp: { findMany: vi.fn() },
  hostingServer: { findMany: vi.fn() },
  hostingRollout: { findMany: vi.fn() },
  releaseSecret: { findMany: vi.fn() },
  secretUse: { findMany: vi.fn() },
  v19FlagState: { findMany: vi.fn() },
  v19Flag: { findMany: vi.fn() },
  ciJob: { findFirst: vi.fn() },
  release: { findMany: vi.fn() },
  watchTrigger: { findMany: vi.fn() },
  deploymentIncident: { findMany: vi.fn() },
  user: { findMany: vi.fn() },
  approvalReach: { create: vi.fn(), findMany: vi.fn() },
  auditEvent: { create: vi.fn() },
}));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => ({ prisma: db }));
const audit = vi.hoisted(() => vi.fn(async (..._args: unknown[]) => undefined));
vi.mock("@/lib/releaseops/auditEventResponder", () => ({ appendAuditEvent: audit }));
const token = vi.hoisted(() => vi.fn());
vi.mock("@/lib/connectors/github/resolveTenantScopedToken", () => ({
  resolveTenantScopedToken: token,
  parseRepositoryFullName: (s: string) => { const [owner, repo] = s.split("/"); return owner && repo ? { owner, repo } : null; },
}));

import { readReach } from "../reachRead";
import { recordReachDecision } from "../reachStore";

const LIVE = "a".repeat(40); const HEAD = "b".repeat(40); const OLD = "c".repeat(40);
const T = (s: string) => new Date(s);

beforeEach(() => {
  vi.clearAllMocks();
  audit.mockResolvedValue(undefined);
  db.deployApprovalRequest.findFirst.mockResolvedValue({ id: "apr_1", kind: "deploy", environmentId: "env_prod", repositoryFullName: "acme/web", commitSha: HEAD, createdAt: T("2026-12-06T10:00:00Z") });
  db.environment.findFirst.mockResolvedValue({ id: "env_prod", name: "Production", tier: "prod", tags: ["tenant:acme-bank", "team:payments", "region:us-east"] });
  db.hostingTarget.findMany.mockResolvedValue([
    { id: "tgt_web", repositoryFullName: "acme/web", serverId: "srv_1", appId: "app_web", domains: ["app.acme.com"], instances: 2, canarySteps: [10] },
    { id: "tgt_api", repositoryFullName: "acme/api", serverId: "srv_1", appId: "app_api", domains: [], instances: 1, canarySteps: [] },
  ]);
  db.hostingApp.findMany.mockResolvedValue([{ id: "app_web", name: "Web", secretNames: ["DATABASE_URL", "MISSING"] }]);
  db.hostingServer.findMany.mockResolvedValue([{ id: "srv_1", name: "prod-1", status: "active", lastSeenAt: T("2026-12-06T09:59:00Z") }]);
  db.hostingRollout.findMany.mockResolvedValue([
    { id: "ro_2", targetId: "tgt_web", executionId: "ex_2", commitSha: LIVE, status: "healthy", canaryState: "promoted", canaryEndedAt: null, triggeredByUserId: "u_dana", reason: null, createdAt: T("2026-12-05T09:00:00Z"), finishedAt: T("2026-12-05T09:04:00Z") },
    { id: "ro_1", targetId: "tgt_web", executionId: "ex_1", commitSha: OLD, status: "superseded", canaryState: null, canaryEndedAt: null, triggeredByUserId: null, reason: null, createdAt: T("2026-12-03T09:00:00Z"), finishedAt: T("2026-12-03T09:03:00Z") },
  ]);
  db.releaseSecret.findMany.mockResolvedValue([
    { name: "DATABASE_URL", environmentId: "", version: 2, rotatedAt: T("2026-11-01T00:00:00Z"), createdAt: T("2026-10-01T00:00:00Z"), rotateEveryDays: null },
    { name: "DATABASE_URL", environmentId: "env_prod", version: 5, rotatedAt: T("2026-11-20T00:00:00Z"), createdAt: T("2026-10-01T00:00:00Z"), rotateEveryDays: 30 },
  ]);
  db.secretUse.findMany.mockResolvedValue([{ name: "DATABASE_URL", consumerLabel: "Web in Production", createdAt: T("2026-12-05T09:01:00Z") }]);
  db.v19FlagState.findMany.mockResolvedValue([{ flagId: "f1", enabled: true, rolloutPercent: 25, updatedAt: T("2026-12-04T12:00:00Z") }, { flagId: "f_archived", enabled: true, rolloutPercent: 100, updatedAt: T("2026-12-04T12:00:00Z") }]);
  db.v19Flag.findMany.mockResolvedValue([{ id: "f1", key: "new-checkout", name: "New checkout" }]);
  db.ciJob.findFirst.mockResolvedValue({ status: "succeeded", finishedAt: T("2026-12-06T09:30:00Z"), createdAt: T("2026-12-06T09:25:00Z"), durationMs: 312_000 });
  db.release.findMany.mockResolvedValue([{ id: "rel_old", commitSha: OLD, status: "deployed" }]);
  db.watchTrigger.findMany.mockResolvedValue([]);
  db.deploymentIncident.findMany.mockResolvedValue([{ releaseId: "rel_old", title: "Checkout 500s", severity: "high", status: "resolved", reportedAt: T("2026-12-03T09:20:00Z"), resolvedAt: T("2026-12-03T10:00:00Z") }]);
  db.user.findMany.mockResolvedValue([{ id: "u_dana", name: "Dana Park" }]);
  token.mockResolvedValue({ ok: true, token: "t" });
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ files: [{ filename: "prisma/migrations/x/migration.sql" }, { filename: "app/page.tsx" }] }), { status: 200 })));
});

describe("readReach", () => {
  it("joins the approval with hosting, secrets, flags, runner, code and history from V19's records", async () => {
    const data = await readReach("org_1", { kind: "approval", id: "apr_1" }, T("2026-12-06T10:01:00Z"));
    expect(data).not.toBeNull();
    expect(data!.apps).toEqual([expect.objectContaining({ name: "Web", liveCommit: LIVE, server: "prod-1", gradual: true })]);
    // Only this repository's app, not every app in the environment.
    expect(data!.apps).toHaveLength(1);
    expect(data!.customers).toEqual([{ key: "tenant", value: "acme-bank" }, { key: "region", value: "us-east" }]);
    // The environment's own secret wins over the shared one; a name with no secret is left out.
    expect(data!.secrets).toEqual([expect.objectContaining({ name: "DATABASE_URL", version: 5, shared: false, lastUsedBy: "Web in Production" })]);
    expect(data!.flags.map((f) => f.key)).toEqual(["new-checkout"]);
    expect(data!.runners.map((r) => r.name)).toEqual(["prod-1", "V19 Runner tests"]);
    expect(data!.code).toMatchObject({ state: "read", base: LIVE, files: 2, rollback: "needs_plan" });
    // GitHub sent no text for the migration, so the Undo check says it could not read it rather than guessing.
    expect(data!.code.undo).toMatchObject({ verdict: "not_checked", files: [{ path: "prisma/migrations/x/migration.sql", state: "not_checked" }] });
    expect(String((fetch as unknown as { mock: { calls: unknown[][] } }).mock.calls[0][0])).toContain(`/repos/acme/web/compare/${LIVE}...${HEAD}`);
    expect(data!.history.map((h) => [h.commit, h.outcome, h.by])).toEqual([[LIVE, "clean", "Dana Park"], [OLD, "incident", "V19, by itself"]]);
    expect(data!.digest).toMatch(/^[a-f0-9]{64}$/);
  });

  it("gives the same digest for the same records, whenever it is read", async () => {
    const a = await readReach("org_1", { kind: "approval", id: "apr_1" }, T("2026-12-06T10:01:00Z"));
    const b = await readReach("org_1", { kind: "approval", id: "apr_1" }, T("2026-12-06T11:30:00Z"));
    expect(a!.digest).toBe(b!.digest);
    expect(a!.readAt).not.toBe(b!.readAt);
  });

  it("says why the code lane is empty when GitHub is not connected", async () => {
    token.mockResolvedValue({ ok: false, error: "github_not_connected" });
    const data = await readReach("org_1", { kind: "approval", id: "apr_1" });
    expect(data!.code).toMatchObject({ state: "unavailable", base: LIVE, note: "GitHub isn't connected for this repository, so the changed files could not be listed." });
  });

  it("keeps going when one source fails", async () => {
    db.v19FlagState.findMany.mockRejectedValue(new Error("down"));
    const data = await readReach("org_1", { kind: "approval", id: "apr_1" });
    expect(data!.flags).toEqual([]);
    expect(data!.apps).toHaveLength(1);
  });

  it("reads an agent request's history from the agent's own reports", async () => {
    db.agentGatewayRequest.findFirst.mockResolvedValue({ id: "gw_1", environmentId: "env_prod", target: "acme/api", summary: "Restart the API", createdAt: T("2026-12-06T10:00:00Z") });
    db.agentGatewayRequest.findMany.mockResolvedValue([{ id: "gw_0", decidedAt: T("2026-12-01T10:00:00Z"), createdAt: T("2026-12-01T09:00:00Z"), outcome: "failed", outcomeDetail: "pod crashloop", outcomeAt: T("2026-12-01T10:10:00Z") }]);
    db.hostingApp.findMany.mockResolvedValue([{ id: "app_api", name: "API", secretNames: [] }]);
    const data = await readReach("org_1", { kind: "gateway", id: "gw_1" });
    expect(data!.subject.kind).toBe("agent_request");
    expect(data!.apps.map((a) => a.name)).toEqual(["API"]);
    expect(data!.history).toEqual([expect.objectContaining({ outcome: "failed", note: "The agent reported failed: pod crashloop. That is its own report." })]);
    expect(data!.code.state).toBe("not_applicable");
  });

  it("returns null for another workspace's approval", async () => {
    db.deployApprovalRequest.findFirst.mockResolvedValue(null);
    expect(await readReach("org_2", { kind: "approval", id: "apr_1" })).toBeNull();
    expect(db.deployApprovalRequest.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { id: "apr_1", organizationId: "org_2" } }));
  });
});

describe("recordReachDecision", () => {
  it("records whether the approver saw this exact picture", async () => {
    db.approvalReach.create.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => ({ id: "rch_1", createdAt: T("2026-12-06T10:02:00Z"), ...data }));
    const fresh = await readReach("org_1", { kind: "approval", id: "apr_1" });
    const same = await recordReachDecision({ organizationId: "org_1", userId: "u_1", subject: { kind: "approval", id: "apr_1" }, decision: "approve", seenDigest: fresh!.digest });
    expect(same?.seen).toBe("same");
    const changed = await recordReachDecision({ organizationId: "org_1", userId: "u_1", subject: { kind: "approval", id: "apr_1" }, decision: "approve", seenDigest: "0".repeat(64) });
    expect(changed?.seen).toBe("changed");
    const none = await recordReachDecision({ organizationId: "org_1", userId: "u_1", subject: { kind: "approval", id: "apr_1" }, decision: "reject", seenDigest: "not-a-digest" });
    expect(none?.seen).toBe("not_opened");
    expect(audit).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ kind: "reach.recorded" }));
    const detail = (audit.mock.calls[0]?.[1] as { detailJson: Record<string, unknown> }).detailJson;
    expect(detail.secrets).toEqual(["DATABASE_URL@v5"]);
  });

  it("never throws when the records are down", async () => {
    db.deployApprovalRequest.findFirst.mockRejectedValue(new Error("down"));
    expect(await recordReachDecision({ organizationId: "org_1", userId: "u_1", subject: { kind: "approval", id: "apr_1" }, decision: "approve" })).toBeNull();
  });

  it("reads the migration text GitHub sends and records what Roll back would not undo", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ files: [
      { filename: "prisma/migrations/20261207_ref/migration.sql", status: "added", patch: "@@ -0,0 +1,2 @@\n+ALTER TABLE \"Booking\" ADD COLUMN \"code\" TEXT;\n+ALTER TABLE \"Booking\" DROP COLUMN \"booking_ref\";" },
      { filename: "app/page.tsx", status: "modified", patch: "@@ -1 +1 @@\n-a\n+b" },
    ] }), { status: 200 })));
    const data = await readReach("org_1", { kind: "approval", id: "apr_1" });
    expect(data!.code.undo).toMatchObject({ verdict: "old_code_breaks", counts: { destroys: 1, safe: 1 } });
    expect(data!.code.undo!.findings[0]).toMatchObject({ object: "Booking.booking_ref", line: 2 });
  });
});
