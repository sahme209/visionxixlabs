// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  policy: vi.fn(), upsert: vi.fn(), targets: vi.fn(), servers: vi.fn(), rollouts: vi.fn(), checks: vi.fn(), services: vi.fn(),
  approval: vi.fn(), run: vi.fn(), create: vi.fn(), visits: vi.fn(), audit: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => ({ prisma: {
  workspacePreviewPolicy: { findUnique: m.policy, upsert: m.upsert },
  hostingTarget: { findMany: m.targets }, hostingServer: { findMany: m.servers }, hostingApp: { findMany: async () => [{ id: "app1", name: "Web" }] },
  environment: { findMany: async () => [{ id: "env_stg", name: "Staging" }] }, hostingRollout: { findMany: m.rollouts },
  watchCheck: { findMany: m.checks }, watchService: { findMany: m.services },
  deployApprovalRequest: { findFirst: m.approval }, agentActionProposal: { findFirst: m.run },
  previewVisit: { create: m.create, findMany: m.visits }, user: { findMany: async () => [{ id: "u1", name: "Dana", email: "dana@acme.com" }] },
} }));
vi.mock("@/lib/releaseops/auditEventResponder", () => ({ appendAuditEvent: m.audit }));

import { listPreviewTargets, listPreviewVisits, readPreviewPolicy, recordPreviewVisit, savePreviewPolicy } from "../previewStore";

const SHA = "a".repeat(40); const OTHER = "b".repeat(40);
const recent = (minutesAgo: number) => new Date(Date.now() - minutesAgo * 60_000).toISOString();
const body = (over: Record<string, unknown> = {}) => ({ host: "staging.acme.com", actor: "person", approvalId: "apr1", startedAt: recent(3), endedAt: recent(1), seenCommitSha: SHA, pages: [{ path: "/", title: "Home", at: recent(3) }, { path: "/orders?x=1", title: "Orders", at: recent(2) }], refused: [], ...over });
const stored = (data: Record<string, unknown>) => ({ id: "pv1", ...data });

beforeEach(() => {
  vi.clearAllMocks();
  m.policy.mockResolvedValue(null);
  m.targets.mockResolvedValue([{ id: "t1", environmentId: "env_stg", repositoryFullName: "acme/web", serverId: "s1", slot: "web", appId: "app1", domains: ["staging.acme.com"] }]);
  m.servers.mockResolvedValue([{ id: "s1", facts: {} }]);
  m.rollouts.mockResolvedValue([{ targetId: "t1", serverId: "s1", slot: "web", appId: "app1", kind: "release", status: "healthy", canaryState: null, commitSha: SHA, repositoryFullName: "acme/web", pullRequestNumber: null, pullRequestTitle: null, finishedAt: new Date("2026-12-06T10:00:00Z"), createdAt: new Date("2026-12-06T09:55:00Z") }]);
  m.checks.mockResolvedValue([{ serviceId: "svc1", name: "Home page", url: "https://status.acme.com/health" }]);
  m.services.mockResolvedValue([{ id: "svc1", name: "Status", environmentId: "env_stg", repositoryFullName: null }]);
  m.approval.mockResolvedValue({ id: "apr1", environmentId: "env_stg", repositoryFullName: "acme/web", commitSha: SHA });
  m.create.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => stored(data));
  m.audit.mockResolvedValue(undefined);
});

describe("registered addresses", () => {
  it("come from V19 Hosting, V19 Watch and the hosts an admin added, with the live commit where V19 deploys", async () => {
    m.policy.mockResolvedValue({ enabled: true, addedHosts: ["qa.acme.com"] });
    const targets = await listPreviewTargets("org1");
    expect(targets.map((t) => [t.host, t.source, t.liveCommitSha])).toEqual([["staging.acme.com", "hosting", SHA], ["status.acme.com", "watch", null], ["qa.acme.com", "added", null]]);
    expect(targets[0]).toMatchObject({ label: "Web · Staging", environmentName: "Staging" });
  });

  it("are on by default with nothing added while the setting was never saved or its table is missing", async () => {
    expect(await readPreviewPolicy("org1")).toEqual({ enabled: true, addedHosts: [] });
    m.policy.mockRejectedValue(new Error("relation does not exist"));
    expect(await readPreviewPolicy("org1")).toEqual({ enabled: true, addedHosts: [] });
  });
});

describe("recording a visit", () => {
  it("stores it against the approval with the build V19 Hosting reports, and writes an audit entry", async () => {
    const result = await recordPreviewVisit({ organizationId: "org1", userId: "u1", body: body() });
    expect(result).toMatchObject({ ok: true, visit: { host: "staging.acme.com", approvalId: "apr1", match: "same", buildChanged: false, byYou: true, pages: [{ path: "/" }, { path: "/orders" }] } });
    expect(m.approval).toHaveBeenCalledWith(expect.objectContaining({ where: { id: "apr1", organizationId: "org1" } }));
    expect(m.create.mock.calls[0]![0].data).toMatchObject({ organizationId: "org1", userId: "u1", actor: "person", agentRunId: null, commitSha: SHA, liveCommitSha: SHA, buildMatch: "same", environmentId: "env_stg" });
    expect(m.audit.mock.calls[0]![1]).toMatchObject({ kind: "preview.visit_recorded", subjectKind: "environment", subjectId: "env_stg" });
    expect(m.audit.mock.calls[0]![1].summary).toContain("Dana looked at staging.acme.com");
    expect(m.audit.mock.calls[0]![1].detailJson.pages).toEqual(["/", "/orders"]);
  });

  it("says so when the address serves a different commit than the one under review", async () => {
    m.approval.mockResolvedValue({ id: "apr1", environmentId: "env_stg", repositoryFullName: "acme/web", commitSha: OTHER });
    const result = await recordPreviewVisit({ organizationId: "org1", userId: "u1", body: body() });
    expect(result).toMatchObject({ ok: true, visit: { match: "different" } });
  });

  it("flags a build that changed between opening the window and recording", async () => {
    const result = await recordPreviewVisit({ organizationId: "org1", userId: "u1", body: body({ seenCommitSha: OTHER }) });
    expect(result).toMatchObject({ ok: true, visit: { buildChanged: true } });
  });

  it("refuses a host that is not registered now, and stores nothing", async () => {
    const result = await recordPreviewVisit({ organizationId: "org1", userId: "u1", body: body({ host: "www.example.org", approvalId: null }) });
    expect(result).toEqual({ ok: false, status: 403, error: "host_not_registered" });
    expect(m.create).not.toHaveBeenCalled();
    expect(m.audit).not.toHaveBeenCalled();
  });

  it("refuses when an admin switched the preview window off", async () => {
    m.policy.mockResolvedValue({ enabled: false, addedHosts: [] });
    expect(await recordPreviewVisit({ organizationId: "org1", userId: "u1", body: body() })).toEqual({ ok: false, status: 403, error: "preview_off" });
  });

  it("refuses an approval from another workspace", async () => {
    m.approval.mockResolvedValue(null);
    expect(await recordPreviewVisit({ organizationId: "org1", userId: "u1", body: body() })).toEqual({ ok: false, status: 404, error: "approval_not_found" });
    expect(m.create).not.toHaveBeenCalled();
  });

  it("accepts an Agent visit only for an app run this person started", async () => {
    m.run.mockResolvedValue(null);
    expect(await recordPreviewVisit({ organizationId: "org1", userId: "u1", body: body({ actor: "agent", approvalId: null, agentRunId: "run1" }) })).toEqual({ ok: false, status: 404, error: "agent_run_not_found" });
    expect(await recordPreviewVisit({ organizationId: "org1", userId: "u1", body: body({ actor: "agent", approvalId: null }) })).toEqual({ ok: false, status: 404, error: "agent_run_not_found" });
    m.run.mockResolvedValue({ id: "run1" });
    const ok = await recordPreviewVisit({ organizationId: "org1", userId: "u1", body: body({ actor: "agent", approvalId: null, agentRunId: "run1", probe: { status: 200, sha256: "c".repeat(64), bytes: 512, ms: 80, textFound: true } }) });
    expect(ok).toMatchObject({ ok: true, visit: { actor: "agent", probe: { status: 200 } } });
    expect(m.run).toHaveBeenLastCalledWith(expect.objectContaining({ where: { id: "run1", organizationId: "org1", proposedByUserId: "u1" } }));
    expect(m.audit.mock.calls[0]![1]).toMatchObject({ kind: "preview.agent_visit_recorded", subjectKind: "workspace" });
  });

  it("still records when the audit trail is down, and answers plainly when the history table is missing", async () => {
    m.audit.mockRejectedValue(new Error("audit down"));
    expect((await recordPreviewVisit({ organizationId: "org1", userId: "u1", body: body() })).ok).toBe(true);
    m.create.mockRejectedValue(new Error("relation does not exist"));
    expect(await recordPreviewVisit({ organizationId: "org1", userId: "u1", body: body() })).toEqual({ ok: false, status: 503, error: "preview_history_unavailable" });
  });

  it("lists nothing rather than failing while the history table is missing", async () => {
    m.visits.mockRejectedValue(new Error("relation does not exist"));
    expect(await listPreviewVisits("org1", "u1")).toEqual([]);
  });
});

describe("saving the setting", () => {
  it("audits what changed in plain words", async () => {
    m.policy.mockResolvedValue({ enabled: true, addedHosts: ["old.acme.com"] });
    const result = await savePreviewPolicy({ organizationId: "org1", userId: "u1", body: { enabled: false, addedHosts: ["qa.acme.com"] } });
    expect(result).toEqual({ ok: true, policy: { enabled: false, addedHosts: ["qa.acme.com"] } });
    expect(m.audit.mock.calls[0]![1]).toMatchObject({ kind: "preview.setting_changed", summary: "Preview window switched off; added qa.acme.com; removed old.acme.com" });
  });

  it("refuses a bad host without saving, and writes no audit entry when nothing changed", async () => {
    expect(await savePreviewPolicy({ organizationId: "org1", userId: "u1", body: { enabled: true, addedHosts: ["127.0.0.1"] } })).toMatchObject({ ok: false, status: 400, error: "host_invalid" });
    expect(m.upsert).not.toHaveBeenCalled();
    await savePreviewPolicy({ organizationId: "org1", userId: "u1", body: { enabled: true, addedHosts: [] } });
    expect(m.audit).not.toHaveBeenCalled();
  });
});
