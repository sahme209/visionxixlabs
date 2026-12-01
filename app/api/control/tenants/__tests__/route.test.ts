// @vitest-environment node
import { beforeEach, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
const m = vi.hoisted(() => ({ ctx: vi.fn(), tCount: vi.fn(async () => 0), clash: vi.fn(async (): Promise<unknown[]> => []), tCreate: vi.fn(async (a: { data: object }) => ({ id: "t1", ...a.data })), eCount: vi.fn(async () => 3), eCreate: vi.fn(async () => ({})), tFind: vi.fn(), tUpdate: vi.fn(async () => ({})), eUpdate: vi.fn(async () => ({})), tenants: vi.fn(async (): Promise<unknown[]> => []), envs: vi.fn(async (): Promise<unknown[]> => []), runs: vi.fn(async (): Promise<unknown[]> => []), audit: vi.fn(async () => true), unenrolled: vi.fn(async () => true) }));
vi.mock("@/lib/auth/currentContext", () => ({ currentContext: m.ctx }));
vi.mock("@/lib/auth/requestOrigin", () => ({ isSameOriginRequest: () => true }));
vi.mock("@/lib/governance/intelligence/enrolledRefusal", () => ({ workspaceUnenrolled: m.unenrolled }));
vi.mock("@/lib/releaseops/auditEventResponder", () => ({ appendAuditEvent: m.audit }));
vi.mock("@/lib/prismaClient", () => ({ Prisma: { PrismaClientKnownRequestError: class extends Error { code = ""; } } }));
vi.mock("@/lib/db", () => {
  const tx = { $executeRaw: async () => 0, tenant: { count: m.tCount, create: m.tCreate, update: m.tUpdate }, environment: { findMany: async (a: { where: { slug?: unknown; tags?: unknown } }) => (a.where.slug ? m.clash() : m.envs()), count: m.eCount, create: m.eCreate, update: m.eUpdate } };
  return { prisma: { tenant: { findMany: m.tenants, findFirst: m.tFind }, environment: { findMany: m.envs }, deploymentExecution: { findMany: m.runs }, $transaction: async (fn: (t: typeof tx) => Promise<unknown>) => fn(tx) } };
});
import { GET, PATCH, POST } from "../route";

const req = (method: string, body: unknown) => new NextRequest("http://localhost/api/control/tenants", { method, body: JSON.stringify(body) });
const admin = { isAuthenticated: true, organizationId: "o", userId: "u", roles: ["admin"] };
beforeEach(() => { vi.clearAllMocks(); m.ctx.mockResolvedValue(admin); });

it("onboards a tenant with its environments, tagged for every existing control", async () => {
  const res = await POST(req("POST", { slug: "mercy", name: "Mercy Health", ring: 1, environments: [{ suffix: "stg", tier: "stage", name: "Staging" }, { suffix: "prod", tier: "prod" }] }));
  expect(res.status).toBe(201);
  expect(m.eCreate).toHaveBeenCalledWith({ data: expect.objectContaining({ slug: "mercy-prod", tier: "prod", tags: ["ring:1", "tenant:mercy"] }) });
  expect(m.audit).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ kind: "tenant.onboarded" }));
});

it("refuses clashing environments, bad input and members", async () => {
  m.clash.mockResolvedValueOnce([{ slug: "mercy-prod" }]);
  expect((await POST(req("POST", { slug: "mercy", name: "Mercy", environments: [{ suffix: "prod", tier: "prod" }] }))).status).toBe(409);
  expect((await POST(req("POST", { slug: "Mercy!", name: "Mercy", environments: [] }))).status).toBe(422);
  m.ctx.mockResolvedValue({ ...admin, roles: ["operator"] });
  expect((await POST(req("POST", { slug: "mercy", name: "Mercy", environments: [{ suffix: "prod", tier: "prod" }] }))).status).toBe(403);
});

it("moving a tenant to an earlier ring or archiving needs an owner; later rings retag its environments", async () => {
  m.tFind.mockResolvedValue({ id: "t1", slug: "mercy", name: "Mercy", ring: 1, archivedAt: null });
  expect((await PATCH(req("PATCH", { slug: "mercy", ring: 0 }))).status).toBe(403);
  expect((await PATCH(req("PATCH", { slug: "mercy", archived: true }))).status).toBe(403);
  m.envs.mockResolvedValueOnce([{ id: "e1", tags: ["ring:1", "tenant:mercy"] }]);
  expect((await PATCH(req("PATCH", { slug: "mercy", ring: 2 }))).status).toBe(200);
  expect(m.eUpdate).toHaveBeenCalledWith({ where: { id: "e1" }, data: { tags: ["ring:2", "tenant:mercy"] } });
});

it("lists tenants with what each environment runs now, and untracked tenant tags", async () => {
  m.tenants.mockResolvedValue([{ id: "t1", slug: "mercy", name: "Mercy", ring: 1, contactEmail: null, notes: null, archivedAt: null }]);
  m.envs.mockResolvedValue([{ id: "e1", slug: "mercy-prod", name: "Mercy prod", tier: "prod", tags: ["ring:1", "tenant:mercy"] }, { id: "e2", slug: "acme-prod", name: "Acme", tier: "prod", tags: ["tenant:acme"] }]);
  m.runs.mockResolvedValue([{ environmentId: "e1", repositoryFullName: "bank/core", sourceCommitSha: "abc", sourceRef: "v2", createdAt: new Date("2026-12-01T00:00:00Z") }, { environmentId: "e1", repositoryFullName: "bank/core", sourceCommitSha: "old", sourceRef: "v1", createdAt: new Date("2026-11-01T00:00:00Z") }]);
  const body = await (await GET()).json();
  expect(body.data.tenants[0].environments[0]).toMatchObject({ slug: "mercy-prod", ring: 1, releases: [{ repository: "bank/core", commit: "abc", ref: "v2" }] });
  expect(body.data.untracked).toEqual(["acme"]);
});
