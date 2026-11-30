import { beforeEach, expect, it, vi } from "vitest";

const m = vi.hoisted(() => {
  const rows = (r: unknown[] = []) => vi.fn(async () => r);
  return {
    ctx: vi.fn(), audit: vi.fn(async () => undefined),
    tables: {
      orgMembership: { findMany: rows([{ userId: "u1", role: "owner", acceptedAt: new Date(0), invitedBy: null, createdAt: new Date(0) }]) },
      environment: { findMany: rows([{ id: "env1", slug: "production" }]) }, axiomApprovalPolicy: { findMany: rows() }, deploymentTarget: { findMany: rows() },
      repository: { findMany: rows() }, deploymentCheck: { findMany: rows() }, deploymentCheckResult: { findMany: rows() }, policyRule: { findMany: rows() },
      deploymentExecution: { findMany: rows() }, agentGatewayRequest: { findMany: rows() }, platformImport: { findMany: rows() }, addOnPurchase: { findMany: rows() },
      creditInvoice: { findMany: rows() }, webhookEndpoint: { findMany: vi.fn(async () => [{ id: "wh1", url: "https://example.com/h" }]) }, apiKey: { findMany: rows() },
      secureAuditRecord: { findMany: rows() }, auditEvent: { findMany: rows() }, serviceDeploymentTarget: { findMany: rows() }, deployApprovalRequest: { findMany: rows() }, branchEnvironmentPolicy: { findMany: rows() }, workspaceIncidentWebhook: { findMany: rows() }, workspaceSessionPolicy: { findMany: rows() }, workflowDeploymentTarget: { findMany: rows() }, approverGroup: { findMany: rows() }, changeTicketRecord: { findMany: rows() }, runbookRun: { findMany: rows() }, tenant: { findMany: rows() }, user: { findMany: rows([{ id: "u1", email: "o@example.com", name: "O" }]) },
    },
  };
});
vi.mock("@/lib/auth/currentContext", () => ({ currentContext: m.ctx }));
vi.mock("@/lib/audit/secureAudit", () => ({ record: m.audit }));
vi.mock("@/lib/db", () => ({ prisma: m.tables }));

beforeEach(() => { vi.clearAllMocks(); m.ctx.mockResolvedValue({ isAuthenticated: true, organizationId: "org1", userId: "u1", roles: ["owner"] }); });

it("gives owners one JSON file of their workspace, without secrets, and audits it", async () => {
  const { GET } = await import("../route");
  const res = await GET();
  expect(res.status).toBe(200);
  const body = JSON.parse(await res.text());
  expect(body.tables.members[0]).toMatchObject({ email: "o@example.com", role: "owner" });
  expect(body.tables.environments).toHaveLength(1);
  expect(m.tables.webhookEndpoint.findMany).toHaveBeenCalledWith(expect.objectContaining({ omit: { secret: true }, where: { organizationId: "org1" } }));
  expect(m.tables.apiKey.findMany).toHaveBeenCalledWith(expect.objectContaining({ omit: { keyHash: true } }));
  expect(res.headers.get("x-v19-export-sha256")).toMatch(/^[0-9a-f]{64}$/);
  expect(m.audit).toHaveBeenCalledWith(expect.objectContaining({ entityRef: "workspace_export" }));
});

it("refuses anyone who is not an owner", async () => {
  m.ctx.mockResolvedValue({ isAuthenticated: true, organizationId: "org1", userId: "u2", roles: ["admin"] });
  const { GET } = await import("../route");
  expect((await GET()).status).toBe(403);
});
