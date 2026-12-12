// @vitest-environment node
import { beforeEach, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
const m = vi.hoisted(() => ({ ctx: vi.fn(), row: vi.fn(), env: vi.fn(), group: vi.fn(), update: vi.fn(async () => ({})), audit: vi.fn(async () => true), independentRequired: vi.fn(async (..._a: unknown[]): Promise<{ independentApprover: boolean; agentChanges: boolean }> => ({ independentApprover: false, agentChanges: false })), wroteChange: vi.fn(async () => null as null | { error: string; message: string }) }));
vi.mock("@/lib/releaseops/independentApprovalGate", () => ({ separationRulesFor: m.independentRequired, approverWroteChange: m.wroteChange }));
vi.mock("@/lib/connectors/github/resolveTenantScopedToken", () => ({ parseRepositoryFullName: (n: string) => { const [owner, repo] = n.split("/"); return owner && repo ? { owner, repo } : null; }, resolveTenantScopedToken: async () => ({ ok: true, token: "t" }) }));
vi.mock("@/lib/auth/currentContext", () => ({ currentContext: m.ctx }));
vi.mock("@/lib/auth/requestOrigin", () => ({ isSameOriginRequest: () => true }));
vi.mock("@/lib/releaseops/auditEventResponder", () => ({ appendAuditEvent: m.audit }));
vi.mock("server-only", () => ({}));
const scope = vi.hoisted(() => ({ refusal: vi.fn(async (..._a: unknown[]): Promise<null | { status: 403 | 503; error: string; message: string }> => null) }));
vi.mock("@/lib/iam/environmentScopeServer", () => ({ environmentScopeRefusal: scope.refusal }));
vi.mock("@/lib/db", () => {
  const tx = { $executeRaw: async () => 0, deployApprovalRequest: { findFirst: m.row, update: m.update }, environment: { findFirst: m.env }, approverGroup: { findFirst: m.group }, user: { findUnique: async (a: { where: { id: string } }) => ({ email: `${a.where.id}@pharma.test`, name: null }) } };
  return { prisma: { deployApprovalRequest: { findFirst: m.row }, $transaction: async (fn: (t: typeof tx) => Promise<unknown>) => fn(tx) } };
});
import { POST } from "../route";

const decide = (decision = "approve") => POST(new NextRequest("http://localhost/api/control/deploy-approvals/r1/decide", { method: "POST", body: JSON.stringify({ decision, note: "Reviewed the change record" }) }), { params: Promise.resolve({ id: "r1" }) });
const pending = { id: "r1", organizationId: "o", environmentId: "e", repositoryFullName: "acme/app", commitSha: "c".repeat(40), status: "pending", requestedBy: "dev", requiredApprovals: 2, approvals: [], expiresAt: new Date(Date.now() + 3_600_000), approverGroupId: "cab" };
beforeEach(() => {
  vi.clearAllMocks();
  m.row.mockResolvedValue(pending);
  m.env.mockResolvedValue({ approverGroupId: "cab" });
  m.group.mockResolvedValue({ memberUserIds: ["b1", "b2"] });
});

it("lets a CAB member who is not an admin approve, and refuses an admin outside the group", async () => {
  m.ctx.mockResolvedValue({ isAuthenticated: true, organizationId: "o", userId: "b1", roles: ["member"] });
  const ok = await decide();
  expect(ok.status).toBe(200);
  expect(await ok.json()).toMatchObject({ data: { status: "pending", approvals: 1, requiredApprovals: 2 } });
  m.ctx.mockResolvedValue({ isAuthenticated: true, organizationId: "o", userId: "a1", roles: ["admin"] });
  const refused = await decide();
  expect(refused.status).toBe(403);
  expect(await refused.json()).toMatchObject({ error: "not_in_approver_group" });
});

it("refuses a decision when the environment's approver rule changed since the request", async () => {
  m.ctx.mockResolvedValue({ isAuthenticated: true, organizationId: "o", userId: "b1", roles: ["member"] });
  m.env.mockResolvedValue({ approverGroupId: null });
  expect(await (await decide()).json()).toMatchObject({ error: "approver_rule_changed" });
});

it("without a group, only owners and admins decide", async () => {
  m.row.mockResolvedValue({ ...pending, approverGroupId: null });
  m.env.mockResolvedValue({ approverGroupId: null });
  m.ctx.mockResolvedValue({ isAuthenticated: true, organizationId: "o", userId: "b1", roles: ["member"] });
  expect(await (await decide()).json()).toMatchObject({ error: "workspace_admin_required" });
  m.ctx.mockResolvedValue({ isAuthenticated: true, organizationId: "o", userId: "a1", roles: ["admin"] });
  expect((await decide()).status).toBe(200);
});

it("keeps each approver's note with their approval", async () => {
  m.ctx.mockResolvedValue({ isAuthenticated: true, organizationId: "o", userId: "b2", roles: ["member"] });
  m.row.mockResolvedValue({ ...pending, approvals: [{ userId: "b1", at: "2026-12-01T10:00:00Z", note: "CAB London" }] });
  await POST(new NextRequest("http://localhost/api/control/deploy-approvals/r1/decide", { method: "POST", body: JSON.stringify({ decision: "approve", note: "CAB NY" }) }), { params: Promise.resolve({ id: "r1" }) });
  const data = (m.update.mock.calls.at(-1) as unknown as [{ data: { approvals: Array<{ userId: string; note?: string }> } }])[0].data;
  expect(data.approvals).toEqual([expect.objectContaining({ userId: "b1", note: "CAB London" }), expect.objectContaining({ userId: "b2", note: "CAB NY", email: "b2@pharma.test" })]);
});

it("an approval needs a reason, like a signature, and so does a rejection (the requester sees it)", async () => {
  m.ctx.mockResolvedValue({ isAuthenticated: true, organizationId: "o", userId: "b1", roles: ["member"] });
  const res = await POST(new NextRequest("http://localhost/api/control/deploy-approvals/r1/decide", { method: "POST", body: JSON.stringify({ decision: "approve" }) }), { params: Promise.resolve({ id: "r1" }) });
  expect(res.status).toBe(400);
  expect(await res.json()).toMatchObject({ error: "approval_reason_required" });
  const bare = await POST(new NextRequest("http://localhost/api/control/deploy-approvals/r1/decide", { method: "POST", body: JSON.stringify({ decision: "reject" }) }), { params: Promise.resolve({ id: "r1" }) });
  expect(bare.status).toBe(400);
  expect(await bare.json()).toMatchObject({ error: "rejection_reason_required" });
  const rej = await POST(new NextRequest("http://localhost/api/control/deploy-approvals/r1/decide", { method: "POST", body: JSON.stringify({ decision: "reject", note: "Wrong commit, ship 2.4.1" }) }), { params: Promise.resolve({ id: "r1" }) });
  expect(rej.status).toBe(200);
});

it("round 19/21: an emergency bypass on a PCI or PHI environment needs a member of its change board, whatever their role", async () => {
  const bypass = { ...pending, kind: "bypass", requiredApprovals: 1 };
  m.row.mockResolvedValue(bypass);
  m.ctx.mockResolvedValue({ isAuthenticated: true, organizationId: "o", userId: "a1", roles: ["admin"] });
  expect(await (await decide()).json()).toMatchObject({ error: "not_in_approver_group" });
  m.ctx.mockResolvedValue({ isAuthenticated: true, organizationId: "o", userId: "b1", roles: ["operator"] });
  expect((await decide()).status).toBe(200);
  m.ctx.mockResolvedValue({ isAuthenticated: true, organizationId: "o", userId: "own", roles: ["owner"] });
  expect(await (await decide()).json()).toMatchObject({ error: "not_in_approver_group" });
});

it("separation of duties: where the deploy rule requires an independent approver, someone who worked on the change can't approve it", async () => {
  m.ctx.mockResolvedValue({ isAuthenticated: true, organizationId: "o", userId: "b1", roles: ["member"] });
  m.independentRequired.mockResolvedValue({ independentApprover: true, agentChanges: false });
  m.wroteChange.mockResolvedValue({ error: "approver_wrote_change", message: "You worked on this change." });
  const refused = await decide();
  expect(refused.status).toBe(403);
  expect(await refused.json()).toMatchObject({ error: "approver_wrote_change", message: "You worked on this change." });
  expect(m.update).not.toHaveBeenCalled();
  expect(m.wroteChange).toHaveBeenCalledWith(expect.objectContaining({ owner: "acme", repo: "app", commitSha: "c".repeat(40), userId: "b1", rules: { independentApprover: true, agentChanges: false } }));
  // A colleague who didn't work on it approves.
  m.wroteChange.mockResolvedValue(null);
  expect((await decide()).status).toBe(200);
  // Rejecting never needs the check.
  m.wroteChange.mockClear();
  await decide("reject");
  expect(m.wroteChange).not.toHaveBeenCalled();
  m.independentRequired.mockResolvedValue({ independentApprover: false, agentChanges: false });
});

it("a custom role limited to other environments can't approve or reject here", async () => {
  m.ctx.mockResolvedValue({ isAuthenticated: true, organizationId: "o", userId: "b1", roles: ["member"] });
  scope.refusal.mockResolvedValue({ status: 403, error: "environment_outside_role", message: "Your role doesn't cover this environment." });
  for (const d of ["approve", "reject"]) {
    const res = await decide(d);
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ error: "environment_outside_role" });
  }
  expect(scope.refusal).toHaveBeenCalledWith("o", "b1", "e");
  expect(m.update).not.toHaveBeenCalled();
  scope.refusal.mockResolvedValue(null);
});
