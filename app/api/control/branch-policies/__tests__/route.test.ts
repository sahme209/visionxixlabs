// @vitest-environment node
import { beforeEach, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const m = vi.hoisted(() => ({
  ctx: vi.fn(), sameOrigin: vi.fn(() => true), unenrolled: vi.fn(async () => true), audit: vi.fn(async () => true),
  policies: vi.fn(async (): Promise<unknown[]> => []), create: vi.fn(async (a: { data: object }) => ({ id: "bp1", ...a.data })),
  findFirst: vi.fn(), deleteMany: vi.fn(async () => ({ count: 1 })),
  envFind: vi.fn(), repoFind: vi.fn(), repos: vi.fn(async (): Promise<unknown[]> => []), envs: vi.fn(async (): Promise<unknown[]> => []),
}));
vi.mock("@/lib/auth/currentContext", () => ({ currentContext: m.ctx }));
vi.mock("@/lib/auth/requestOrigin", () => ({ isSameOriginRequest: m.sameOrigin }));
vi.mock("@/lib/governance/intelligence/enrolledRefusal", () => ({ workspaceUnenrolled: m.unenrolled }));
vi.mock("@/lib/releaseops/auditEventResponder", () => ({ appendAuditEvent: m.audit }));
vi.mock("@/lib/db", () => ({ prisma: {
  branchEnvironmentPolicy: { findMany: m.policies, create: m.create, findFirst: m.findFirst, deleteMany: m.deleteMany },
  repository: { findUnique: m.repoFind, findMany: m.repos },
  environment: { findUnique: m.envFind, findMany: m.envs },
} }));
import { DELETE, GET, POST } from "../route";

const url = "http://localhost/api/control/branch-policies";
const post = (body: unknown) => new NextRequest(url, { method: "POST", body: JSON.stringify(body) });
const del = (id: string) => new NextRequest(`${url}?id=${id}`, { method: "DELETE" });
const admin = { isAuthenticated: true, organizationId: "o", userId: "u", roles: ["admin"] };
const member = { ...admin, roles: ["operator"] };
const envs: Record<string, { id: string; organizationId: string; tier: string }> = {
  stg: { id: "stg", organizationId: "o", tier: "stage" }, prod: { id: "prod", organizationId: "o", tier: "prod" }, other: { id: "other", organizationId: "x", tier: "prod" },
};

beforeEach(() => {
  vi.clearAllMocks();
  m.ctx.mockResolvedValue(admin);
  m.envFind.mockImplementation(async (a: { where: { id: string } }) => envs[a.where.id] ?? null);
  m.repoFind.mockImplementation(async (a: { where: { id: string } }) => (a.where.id === "r1" ? { id: "r1", organizationId: "o" } : null));
});

it("lists this workspace's rules with the repositories and environments to choose from", async () => {
  m.policies.mockResolvedValue([{ id: "bp1", branchPattern: "main" }]);
  m.repos.mockResolvedValue([{ id: "r1", remoteOwner: "bank", remoteName: "core" }]);
  m.envs.mockResolvedValue([{ id: "prod", name: "Production", tier: "prod" }]);
  const body = await (await GET()).json();
  expect(body.data).toMatchObject({ canManage: true, policies: [{ id: "bp1" }], repositories: [{ id: "r1", displayName: "bank/core" }], environments: [{ id: "prod" }] });
  expect(m.policies).toHaveBeenCalledWith(expect.objectContaining({ where: { organizationId: "o" } }));
  m.ctx.mockResolvedValue(member);
  expect((await (await GET()).json()).data.canManage).toBe(false);
  m.ctx.mockResolvedValue({ isAuthenticated: false, roles: [] });
  expect((await GET()).status).toBe(403);
});

it("adds a rule from the cockpit and audits it", async () => {
  const res = await POST(post({ repositoryId: "r1", environmentId: "stg", branchPattern: "release/*", requireTestsPassing: true, requiredCheckNames: ["build"] }));
  expect(res.status).toBe(201);
  expect(m.create).toHaveBeenCalledWith({ data: expect.objectContaining({ organizationId: "o", branchPattern: "release/*", requireTestsPassing: true, requiredCheckNames: ["build"] }) });
  expect(m.audit).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ kind: "branch_validation.policy_created", summary: 'Created branch policy "release/*" from cockpit' }));
});

it("holds production rules to the same minimum controls as the desktop app", async () => {
  const weak = await POST(post({ repositoryId: "r1", environmentId: "prod", branchPattern: "main", requirePrLink: true }));
  expect(weak.status).toBe(409);
  expect((await weak.json()).error).toBe("production_policy_controls_required");
  const strong = await POST(post({ repositoryId: "r1", environmentId: "prod", branchPattern: "main", requirePrLink: true, requireTestsPassing: true, requirePromotionFromEnvironmentId: "stg" }));
  expect(strong.status).toBe(201);
});

it("refuses members, other workspaces' environments, bad input and cross-origin posts", async () => {
  expect((await POST(post({ repositoryId: "r1", environmentId: "other", branchPattern: "main" }))).status).toBe(404);
  expect((await POST(post({ repositoryId: "r1" }))).status).toBe(400);
  m.sameOrigin.mockReturnValueOnce(false);
  expect((await POST(post({ repositoryId: "r1", environmentId: "stg", branchPattern: "main" }))).status).toBe(403);
  m.ctx.mockResolvedValue(member);
  expect((await POST(post({ repositoryId: "r1", environmentId: "stg", branchPattern: "main" }))).status).toBe(403);
  expect((await DELETE(del("bp1"))).status).toBe(403);
  expect(m.create).not.toHaveBeenCalled();
  expect(m.deleteMany).not.toHaveBeenCalled();
});

it("removes a rule scoped to the workspace and audits it; pauses while Governance is enrolled", async () => {
  m.findFirst.mockResolvedValue({ branchPattern: "main" });
  expect((await DELETE(del("bp1"))).status).toBe(200);
  expect(m.deleteMany).toHaveBeenCalledWith({ where: { id: "bp1", organizationId: "o" } });
  expect(m.audit).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ kind: "branch_validation.policy_removed", summary: 'Removed branch policy "main" from cockpit' }));
  m.findFirst.mockResolvedValue(null);
  expect((await DELETE(del("gone"))).status).toBe(404);
  m.unenrolled.mockResolvedValueOnce(false);
  expect((await DELETE(del("bp1"))).status).toBe(409);
  expect((await DELETE(del("bad id!"))).status).toBe(404);
});
