// @vitest-environment node
import { beforeEach, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
const m = vi.hoisted(() => ({ ctx: vi.fn(), origin: vi.fn(() => true), members: vi.fn(), find: vi.fn(), count: vi.fn(async () => 0), create: vi.fn(), update: vi.fn(), del: vi.fn(), envs: vi.fn(async (): Promise<unknown[]> => []), envCount: vi.fn(async () => 0), list: vi.fn(async () => []), audit: vi.fn(async () => true) }));
vi.mock("@/lib/auth/currentContext", () => ({ currentContext: m.ctx }));
vi.mock("@/lib/auth/requestOrigin", () => ({ isSameOriginRequest: m.origin }));
vi.mock("@/lib/releaseops/auditEventResponder", () => ({ appendAuditEvent: m.audit }));
vi.mock("@/lib/db", () => {
  const tx = { $executeRaw: async () => 0, approverGroup: { findFirst: m.find, count: m.count, create: m.create, update: m.update }, environment: { count: m.envCount } };
  return { prisma: { orgMembership: { findMany: m.members }, approverGroup: { findFirst: m.find, findMany: m.list, delete: m.del }, environment: { findMany: m.envs }, $transaction: async (fn: (t: typeof tx) => Promise<unknown>) => fn(tx) } };
});
import { DELETE, POST, PUT } from "../route";

const req = (method: string, body?: unknown, q = "") => new NextRequest(`http://localhost/api/control/approver-groups${q}`, { method, ...(body ? { body: JSON.stringify(body) } : {}) });
const admin = { isAuthenticated: true, organizationId: "o", userId: "u-admin", roles: ["admin"] };
const owner = { ...admin, userId: "u-owner", roles: ["owner"] };
const cab = { slug: "cab", name: "Change advisory board", memberUserIds: ["b1", "b2", "b3"] };
beforeEach(() => {
  vi.clearAllMocks();
  m.ctx.mockResolvedValue(admin);
  m.members.mockImplementation(async (a: { where: { userId: { in: string[] } } }) => a.where.userId.in.filter((u) => u !== "stranger").map((userId) => ({ userId })));
  m.find.mockResolvedValue(null);
  m.create.mockImplementation(async (a: { data: object }) => ({ id: "g1", ...a.data }));
  m.update.mockImplementation(async (a: { data: object }) => ({ id: "g1", ...a.data }));
});

it("admins create a group of workspace members; strangers and duplicates are refused", async () => {
  expect((await POST(req("POST", cab))).status).toBe(201);
  expect(m.audit).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ kind: "approver_group.created", detailJson: expect.objectContaining({ after: ["b1", "b2", "b3"] }) }));
  const stranger = await POST(req("POST", { ...cab, memberUserIds: ["b1", "stranger"] }));
  expect(stranger.status).toBe(400);
  expect(await stranger.json()).toMatchObject({ error: "group_member_not_in_workspace", userIds: ["stranger"] });
  m.find.mockResolvedValue({ id: "g1", memberUserIds: cab.memberUserIds });
  expect((await POST(req("POST", cab))).status).toBe(409);
});

it("only owners remove members or delete; admins may add", async () => {
  m.find.mockResolvedValue({ id: "g1", memberUserIds: ["b1", "b2"] });
  expect((await PUT(req("PUT", { ...cab, memberUserIds: ["b1", "b2", "b3"] }))).status).toBe(200);
  expect((await PUT(req("PUT", { ...cab, memberUserIds: ["b1"] }))).status).toBe(403);
  expect((await DELETE(req("DELETE", undefined, "?slug=cab"))).status).toBe(403);
  m.ctx.mockResolvedValue(owner);
  expect((await PUT(req("PUT", { ...cab, memberUserIds: ["b1"] }))).status).toBe(200);
  m.envs.mockResolvedValueOnce([{ name: "Production" }]);
  const inUse = await DELETE(req("DELETE", undefined, "?slug=cab"));
  expect(inUse.status).toBe(409);
  expect(await inUse.json()).toMatchObject({ error: "group_in_use", environments: ["Production"] });
  expect((await DELETE(req("DELETE", undefined, "?slug=cab"))).status).toBe(200);
});

it("members can't change groups, and payloads are validated", async () => {
  m.ctx.mockResolvedValue({ ...admin, roles: ["member"] });
  expect((await POST(req("POST", cab))).status).toBe(403);
  m.ctx.mockResolvedValue(admin);
  expect((await POST(req("POST", { ...cab, slug: "Bad Slug" }))).status).toBe(400);
  expect((await POST(req("POST", { ...cab, memberUserIds: [] }))).status).toBe(400);
});

it("an admin can't add themselves to a group of approvers; an owner can", async () => {
  expect((await POST(req("POST", { ...cab, memberUserIds: ["b1", "u-admin"] }))).status).toBe(403);
  m.find.mockResolvedValue({ id: "g1", memberUserIds: ["b1"] });
  const res = await PUT(req("PUT", { ...cab, memberUserIds: ["b1", "u-admin"] }));
  expect(res.status).toBe(403);
  expect(await res.json()).toMatchObject({ error: "workspace_owner_required_to_add_yourself" });
  m.ctx.mockResolvedValue(owner);
  expect((await PUT(req("PUT", { ...cab, memberUserIds: ["b1", "u-admin"] }))).status).toBe(200);
});

it("round 19: once an environment relies on a group, adding approvers needs an owner", async () => {
  m.find.mockResolvedValue({ id: "g1", slug: "pci-cab", name: "PCI CAB", memberUserIds: ["u-a", "u-b"] });
  m.envCount.mockResolvedValueOnce(1);
  const res = await PUT(req("PUT", { slug: "pci-cab", name: "PCI CAB", memberUserIds: ["u-a", "u-b", "u-dev"] }));
  expect(res.status).toBe(403);
  expect((await res.json()).error).toBe("workspace_owner_required_to_add_approvers");
});
