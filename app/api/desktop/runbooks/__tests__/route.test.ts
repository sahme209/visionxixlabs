import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const m = vi.hoisted(() => ({
  resolve: vi.fn(),
  db: {
    workspaceRunbook: { findMany: vi.fn() }, runbookRun: { findMany: vi.fn() },
    tenant: { findMany: vi.fn() }, environment: { findMany: vi.fn() }, deploymentExecution: { findMany: vi.fn() },
    deploymentCheck: { findMany: vi.fn() }, deploymentCheckResult: { findMany: vi.fn() },
  },
}));
vi.mock("@/lib/desktop/resolveRequestDesktopSession", () => ({ resolveRequestDesktopSession: m.resolve }));
vi.mock("@/lib/db", () => ({ prisma: m.db }));

const member = { id: "s1", userId: "u1", organizationId: "org-1", credentialKind: "desktop_session", role: "read_only", capabilities: ["workspace:read"] };
const req = (path: string) => new NextRequest(`https://app.test${path}`);
const at = new Date("2026-12-01T00:00:00Z");

beforeEach(() => { vi.clearAllMocks(); m.resolve.mockResolvedValue(member); });

describe("desktop runbooks, tenants and checks", () => {
  it("lists runbooks with steps, approvals and recent runs; an invalid stored runbook is listed by name only", async () => {
    m.db.workspaceRunbook.findMany.mockResolvedValue([
      { id: "r1", key: "db-failover", title: "Database failover", trigger: "incident", steps: [{ title: "Promote replica", detail: "", approval: "two_admins" }], enabled: true, version: 3, updatedAt: at, repositoryFullName: null, workflowFile: null, executionRef: null, environmentSlugs: [] },
      { id: "r2", key: "broken", title: "Broken", trigger: "manual", steps: "nope", enabled: true, version: 1, updatedAt: at, repositoryFullName: null, workflowFile: null, executionRef: null, environmentSlugs: [] },
    ]);
    m.db.runbookRun.findMany.mockResolvedValue([{ id: "run1", runbookId: "r1", status: "approved", reason: "outage", createdAt: at }]);
    const { GET } = await import("../route");
    const body = await (await GET(req("/api/desktop/runbooks"))).json();
    expect(body.data.runbooks[0]).toMatchObject({ key: "db-failover", invalid: false, approvals: { gated: 1, strongest: "two_admins" }, recentRuns: [{ id: "run1" }] });
    expect(body.data.runbooks[1]).toMatchObject({ key: "broken", invalid: true, steps: [] });
    expect(m.resolve).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ allowApiKey: false, requiredCapability: "workspace:read" }));
  });

  it("refuses without a desktop session and reports an unavailable store", async () => {
    const { GET } = await import("../route");
    m.resolve.mockResolvedValueOnce(null);
    expect((await GET(req("/api/desktop/runbooks"))).status).toBe(401);
    m.db.workspaceRunbook.findMany.mockRejectedValueOnce(new Error("down"));
    expect((await GET(req("/api/desktop/runbooks"))).status).toBe(503);
  });

  it("lists tenants with their environments and what they run now", async () => {
    m.db.tenant.findMany.mockResolvedValue([{ slug: "acme", name: "Acme", ring: 1, archivedAt: null }]);
    m.db.environment.findMany.mockResolvedValue([{ id: "e1", slug: "acme-prod", name: "Acme prod", tier: "prod", tags: ["tenant:acme", "ring:1"] }, { id: "e2", slug: "staging", name: "Staging", tier: "staging", tags: [] }]);
    m.db.deploymentExecution.findMany.mockResolvedValue([{ environmentId: "e1", repositoryFullName: "acme/api", sourceCommitSha: "a".repeat(40), sourceRef: "main", createdAt: at }]);
    const { GET } = await import("../../tenants/route");
    const body = await (await GET(req("/api/desktop/tenants"))).json();
    expect(body.data.tenants).toEqual([{ slug: "acme", name: "Acme", ring: 1, archived: false, environments: [{ slug: "acme-prod", name: "Acme prod", tier: "prod", ring: 1, releases: [{ repository: "acme/api", commit: "a".repeat(40), ref: "main", at: at.toISOString() }] }] }]);
    expect(m.db.tenant.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { organizationId: "org-1" } }));
  });

  it("lists every check in stage order with its latest result, and hides results that can't be read", async () => {
    m.db.deploymentCheck.findMany.mockResolvedValue([
      { key: "a-zap", name: "ZAP", kind: "dast", stage: "verify", mode: "advisory", enabled: true, version: 1, updatedAt: at },
      { key: "unit", name: "Unit tests", kind: "tests", stage: "validate", mode: "blocking", enabled: true, version: 2, updatedAt: at },
    ]);
    m.db.deploymentCheckResult.findMany.mockResolvedValue([{ checkKey: "unit", status: "passed", reportedAt: at, releaseRef: "b".repeat(40), runUrl: null }]);
    const { GET } = await import("../../checks/catalog/route");
    const body = await (await GET(req("/api/desktop/checks/catalog"))).json();
    expect(body.data.checks.map((c: { key: string }) => c.key)).toEqual(["unit", "a-zap"]);
    expect(body.data.checks[0].latest).toMatchObject({ status: "passed" });
    expect(body.data.checks[1].latest).toBeNull();
    m.db.deploymentCheckResult.findMany.mockRejectedValueOnce(new Error("down"));
    const hidden = await (await GET(req("/api/desktop/checks/catalog"))).json();
    expect(hidden.data.resultsAvailable).toBe(false);
    expect(hidden.data.checks[0].latest).toBeUndefined();
  });
});
