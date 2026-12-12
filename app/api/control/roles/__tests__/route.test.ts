// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
const m = vi.hoisted(() => ({ ctx: vi.fn(), sameOrigin: true, roles: { findMany: vi.fn(), count: vi.fn(), create: vi.fn(), updateMany: vi.fn(), deleteMany: vi.fn(), findFirst: vi.fn() }, members: { findMany: vi.fn(), findUnique: vi.fn(), update: vi.fn(), updateMany: vi.fn() }, envs: { findMany: vi.fn() }, scopes: { findMany: vi.fn(), findUnique: vi.fn(), upsert: vi.fn(), deleteMany: vi.fn() }, audit: vi.fn() }));
vi.mock("@/lib/auth/currentContext", () => ({ currentContext: m.ctx }));
vi.mock("@/lib/auth/requestOrigin", () => ({ isSameOriginRequest: () => m.sameOrigin }));
vi.mock("@/lib/audit/secureAudit", () => ({ record: m.audit }));
vi.mock("@/lib/db", () => {
  const tx = { orgMembership: m.members, workspaceCustomRole: m.roles };
  return { prisma: { workspaceCustomRole: m.roles, orgMembership: m.members, environment: m.envs, workspaceCustomRoleScope: m.scopes, $transaction: async (fn: (t: typeof tx) => unknown) => fn(tx) } };
});
import { DELETE, GET, PATCH, POST } from "../route";
import { POST as ASSIGN } from "../assign/route";

const admin = { isAuthenticated: true, organizationId: "org_1", userId: "u_1", email: "a@x.test", roles: ["admin"] };
const req = (method: string, body?: unknown, path = "/api/control/roles") => new NextRequest(`http://localhost${path}`, { method, body: body === undefined ? undefined : JSON.stringify(body) });
const role = { name: "No bypass", removedCapabilities: ["deploy:production_bypass"] };
beforeEach(() => {
  vi.clearAllMocks(); m.sameOrigin = true; m.ctx.mockResolvedValue(admin);
  m.roles.findMany.mockResolvedValue([]); m.members.findMany.mockResolvedValue([]); m.roles.count.mockResolvedValue(0);
  m.roles.create.mockImplementation(async (a: { data: Record<string, unknown> }) => ({ id: "r1", ...a.data })); m.roles.updateMany.mockResolvedValue({ count: 1 }); m.roles.deleteMany.mockResolvedValue({ count: 1 });
  m.members.findUnique.mockResolvedValue({ role: "operator", acceptedAt: new Date() }); m.roles.findFirst.mockResolvedValue({ id: "r1" });
  m.envs.findMany.mockResolvedValue([{ id: "env_stg", name: "Staging", tier: "staging" }, { id: "env_prd", name: "Production", tier: "prod" }]);
  m.scopes.findMany.mockResolvedValue([]); m.scopes.findUnique.mockResolvedValue(null); m.scopes.upsert.mockResolvedValue({}); m.scopes.deleteMany.mockResolvedValue({ count: 0 });
});

describe("/api/control/roles", () => {
  it("lists roles and members for any member; only admins may change them", async () => {
    m.ctx.mockResolvedValue({ ...admin, roles: ["viewer"] });
    expect((await (await GET()).json()).data.canEdit).toBe(false);
    expect((await POST(req("POST", role))).status).toBe(403);
    expect((await ASSIGN(req("POST", { userId: "u_2", customRoleId: "r1" }, "/api/control/roles/assign"))).status).toBe(403);
  });
  it("creates a validated role in the workspace", async () => {
    expect((await POST(req("POST", role))).status).toBe(201);
    expect(m.roles.create.mock.calls[0][0].data).toEqual({ organizationId: "org_1", name: "No bypass", description: "", removedCapabilities: ["deploy:production_bypass"], createdByUserId: "u_1" });
    expect((await POST(req("POST", { name: "x", removedCapabilities: ["god:mode"] }))).status).toBe(400);
  });
  it("updates and deletes only within the workspace, clearing members on delete", async () => {
    expect((await PATCH(req("PATCH", { id: "r1", ...role }))).status).toBe(200);
    expect(m.roles.updateMany.mock.calls[0][0].where).toEqual({ id: "r1", organizationId: "org_1" });
    expect((await DELETE(req("DELETE", { id: "r1" }))).status).toBe(200);
    expect(m.members.updateMany.mock.calls[0][0]).toEqual({ where: { organizationId: "org_1", customRoleId: "r1" }, data: { customRoleId: null } });
    m.roles.deleteMany.mockResolvedValue({ count: 0 });
    expect((await DELETE(req("DELETE", { id: "r9" }))).status).toBe(404);
  });
  it("assigns only to non-admin members, only roles from this workspace, and can clear", async () => {
    const assign = (b: unknown) => ASSIGN(req("POST", b, "/api/control/roles/assign"));
    expect((await assign({ userId: "u_2", customRoleId: "r1" })).status).toBe(200);
    expect(m.members.update.mock.calls[0][0]).toEqual({ where: { userId_organizationId: { userId: "u_2", organizationId: "org_1" } }, data: { customRoleId: "r1" } });
    m.members.findUnique.mockResolvedValue({ role: "admin", acceptedAt: new Date() });
    expect((await (await assign({ userId: "u_3", customRoleId: "r1" })).json()).error).toBe("role_not_assignable_to_owner_or_admin");
    expect((await assign({ userId: "u_3", customRoleId: null })).status).toBe(200);
    m.members.findUnique.mockResolvedValue({ role: "operator", acceptedAt: new Date() }); m.roles.findFirst.mockResolvedValue(null);
    expect((await assign({ userId: "u_2", customRoleId: "other-org-role" })).status).toBe(404);
    m.members.findUnique.mockResolvedValue(null);
    expect((await assign({ userId: "ghost", customRoleId: null })).status).toBe(404);
  });
  it("limits a role to chosen environments of this workspace, and lists the limit", async () => {
    expect((await POST(req("POST", { name: "Staging only", removedCapabilities: [], environmentIds: ["env_stg"] }))).status).toBe(201);
    expect(m.scopes.upsert.mock.calls[0][0]).toEqual({ where: { roleId: "r1" }, create: { roleId: "r1", organizationId: "org_1", environmentIds: ["env_stg"], updatedBy: "u_1" }, update: { environmentIds: ["env_stg"], updatedBy: "u_1" } });
    expect(m.audit.mock.calls.at(-1)?.[0].detail.environmentIds).toEqual(["env_stg"]);
    // Nothing removed and no limit is still refused; an environment from elsewhere is refused.
    expect((await (await POST(req("POST", { name: "Empty", removedCapabilities: [], environmentIds: [] }))).json()).error).toBe("nothing_removed");
    expect((await (await POST(req("POST", { name: "Other", removedCapabilities: [], environmentIds: ["env_elsewhere"] }))).json()).error).toBe("environments_invalid");
    m.roles.findMany.mockResolvedValue([{ id: "r1", name: "Staging only", description: "", removedCapabilities: [] }, { id: "r2", name: "No bypass", description: "", removedCapabilities: ["deploy:production_bypass"] }]);
    m.scopes.findMany.mockResolvedValue([{ roleId: "r1", environmentIds: ["env_stg"] }]);
    const data = (await (await GET()).json()).data;
    expect(data.roles.map((r: { environmentIds: unknown }) => r.environmentIds)).toEqual([["env_stg"], null]);
    expect(data.scopesReadable).toBe(true);
  });
  it("removes a role it couldn't limit rather than leave it covering every environment", async () => {
    m.scopes.upsert.mockRejectedValue(new Error("down"));
    expect((await (await POST(req("POST", { name: "Staging only", removedCapabilities: [], environmentIds: ["env_stg"] }))).json()).error).toBe("role_scope_unavailable");
    expect(m.roles.deleteMany.mock.calls[0][0]).toEqual({ where: { id: "r1", organizationId: "org_1" } });
  });
  it("keeps a stored limit when the form doesn't send one, clears it with an empty list, and deletes it with the role", async () => {
    m.scopes.findUnique.mockResolvedValue({ organizationId: "org_1", environmentIds: ["env_stg"] });
    expect((await PATCH(req("PATCH", { id: "r1", name: "Staging only", removedCapabilities: [] }))).status).toBe(200);
    expect(m.scopes.upsert).not.toHaveBeenCalled();
    expect((await PATCH(req("PATCH", { id: "r1", ...role, environmentIds: [] }))).status).toBe(200);
    expect(m.scopes.deleteMany.mock.calls[0][0]).toEqual({ where: { roleId: "r1", organizationId: "org_1" } });
    await DELETE(req("DELETE", { id: "r1" }));
    expect(m.scopes.deleteMany.mock.calls.at(-1)?.[0]).toEqual({ where: { roleId: "r1", organizationId: "org_1" } });
  });
  it("says when limits can't be read instead of showing every environment", async () => {
    m.roles.findMany.mockResolvedValue([{ id: "r1", name: "x", description: "", removedCapabilities: ["deploy:production_bypass"] }]);
    m.scopes.findMany.mockRejectedValue(new Error("down"));
    const data = (await (await GET()).json()).data;
    expect(data.scopesReadable).toBe(false);
    expect(data.roles[0].environmentIds).toBeUndefined();
    m.scopes.findMany.mockRejectedValue(Object.assign(new Error("missing"), { code: "P2021" }));
    expect((await (await GET()).json()).data.roles[0].environmentIds).toBeNull();
  });
});
