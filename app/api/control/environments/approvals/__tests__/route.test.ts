import { beforeEach, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const m = vi.hoisted(() => ({
  context: vi.fn(), origin: vi.fn(), audit: vi.fn(async () => undefined),
  env: vi.fn(), policyFind: vi.fn(), policyCreate: vi.fn(), envUpdate: vi.fn(), count: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/auth/currentContext", () => ({ currentContext: m.context }));
vi.mock("@/lib/auth/requestOrigin", () => ({ isSameOriginRequest: m.origin }));
vi.mock("@/lib/audit/secureAudit", () => ({ record: m.audit }));
vi.mock("@/lib/db", () => {
  const tx = { environment: { findFirst: m.env, updateMany: m.envUpdate }, axiomApprovalPolicy: { findFirst: m.policyFind, create: m.policyCreate } };
  return { prisma: { ...tx, orgMembership: { count: m.count }, $transaction: (fn: (t: typeof tx) => unknown) => fn(tx) } };
});

const as = (role: string) => ({ isAuthenticated: true, organizationId: "org", userId: "u1", email: "u@example.test", roles: [role] });
beforeEach(() => {
  vi.clearAllMocks();
  m.origin.mockReturnValue(true); m.context.mockResolvedValue(as("owner"));
  m.env.mockResolvedValue({ id: "env_prod", slug: "production", approvalPolicyId: null });
  m.policyFind.mockResolvedValue(null); m.policyCreate.mockResolvedValue({ id: "pol_1" });
  m.envUpdate.mockResolvedValue({ count: 1 }); m.count.mockResolvedValue(1);
});
const put = (body: unknown) => new NextRequest("https://example.test/api/control/environments/approvals", { method: "PUT", body: JSON.stringify(body) });

it("adds a 1-approval rule and audits it; a single-admin workspace can still approve as its sole owner or admin", async () => {
  const { PUT } = await import("../route");
  const res = await PUT(put({ environmentId: "env_prod", level: 1 }));
  expect(res.status).toBe(200);
  expect((await res.json()).data).toEqual({ level: 1, approversShort: 0 });
  expect(m.policyCreate).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ organizationId: "org", requiredApprovals: 1, requiredRoles: ["owner", "admin"], enabled: true, blockAction: false }) }));
  expect(m.envUpdate).toHaveBeenCalledWith({ where: { id: "env_prod", organizationId: "org" }, data: { approvalPolicyId: "pol_1" } });
  expect(m.audit).toHaveBeenCalledWith(expect.objectContaining({ action: "environment.approvals_changed", detail: { environment: "production", from: 0, to: 1, approverGroupFrom: null, approverGroupTo: null } }));
});

it("reuses the workspace's existing policy for a level", async () => {
  m.policyFind.mockResolvedValue({ id: "pol_existing" });
  const { PUT } = await import("../route");
  await PUT(put({ environmentId: "env_prod", level: 1 }));
  expect(m.policyCreate).not.toHaveBeenCalled();
  expect(m.envUpdate).toHaveBeenCalledWith(expect.objectContaining({ data: { approvalPolicyId: "pol_existing" } }));
});

it("lets only owners lower or remove a rule", async () => {
  m.env.mockResolvedValue({ id: "env_prod", slug: "production", approvalPolicyId: "pol_1" });
  m.policyFind.mockResolvedValue({ requiredApprovals: 1, enabled: true });
  m.context.mockResolvedValue(as("admin"));
  const { PUT } = await import("../route");
  const refused = await PUT(put({ environmentId: "env_prod", level: 0 }));
  expect(refused.status).toBe(403);
  expect((await refused.json()).error).toBe("workspace_owner_required_to_lower");
  expect(m.envUpdate).not.toHaveBeenCalled();
  m.context.mockResolvedValue(as("owner"));
  expect((await PUT(put({ environmentId: "env_prod", level: 0 }))).status).toBe(200);
  expect(m.envUpdate).toHaveBeenCalledWith(expect.objectContaining({ data: { approvalPolicyId: null } }));
});

it("refuses members, cross-origin requests, bad levels and unknown environments", async () => {
  const { PUT } = await import("../route");
  m.context.mockResolvedValue(as("member"));
  expect((await PUT(put({ environmentId: "env_prod", level: 1 }))).status).toBe(403);
  m.context.mockResolvedValue(as("owner")); m.origin.mockReturnValue(false);
  expect((await PUT(put({ environmentId: "env_prod", level: 1 }))).status).toBe(403);
  m.origin.mockReturnValue(true);
  expect((await PUT(put({ environmentId: "env_prod", level: 6 }))).status).toBe(400);
  m.env.mockResolvedValue(null);
  expect((await PUT(put({ environmentId: "env_x", level: 1 }))).status).toBe(404);
  expect(m.envUpdate).not.toHaveBeenCalled();
});
