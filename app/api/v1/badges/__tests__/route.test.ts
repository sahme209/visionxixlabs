// @vitest-environment node
import { beforeEach, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
const m = vi.hoisted(() => ({
  auth: vi.fn(),
  owner: vi.fn(async (): Promise<unknown> => ({ userId: "u1", role: "admin" })),
  env: vi.fn(async (): Promise<unknown> => ({ id: "env_prod", name: "Production" })),
  envs: vi.fn(async (): Promise<unknown[]> => [{ id: "env_prod", slug: "production" }]),
  find: vi.fn(async (): Promise<unknown> => null),
  many: vi.fn(async (): Promise<unknown[]> => []),
  count: vi.fn(async () => 0),
  create: vi.fn(async (a: { data: Record<string, unknown> }): Promise<unknown> => ({ token: a.data.token, label: a.data.label, repositoryFullName: a.data.repositoryFullName, environmentId: a.data.environmentId, createdAt: new Date("2026-12-01T00:00:00Z") })),
  update: vi.fn(async (): Promise<unknown> => ({})),
  updateMany: vi.fn(async () => ({ count: 1 })),
  audit: vi.fn(async () => true),
}));
vi.mock("@/lib/security/authenticateApiKey", () => ({ authenticateApiKey: m.auth }));
vi.mock("@/lib/security/apiKeyOwner", () => ({ resolveApiKeyOwner: m.owner }));
vi.mock("@/lib/releaseops/auditEventResponder", () => ({ appendAuditEvent: m.audit }));
vi.mock("@/lib/db", () => ({ prisma: {
  environment: { findFirst: m.env, findMany: m.envs },
  deploymentBadge: { findFirst: m.find, findMany: m.many, count: m.count, create: m.create, update: m.update, updateMany: m.updateMany },
} }));
import { DELETE, GET, PUT } from "../route";

const put = (body: unknown) => PUT(new NextRequest("https://visionxixlabs.com/api/v1/badges", { method: "PUT", headers: { authorization: "Bearer k" }, body: JSON.stringify(body) }));
const existing = { id: "b1", token: "T".repeat(32), label: "Production", repositoryFullName: "acme/api", environmentId: "env_prod", createdAt: new Date("2026-11-01T00:00:00Z") };
beforeEach(() => { vi.clearAllMocks(); m.auth.mockResolvedValue({ ok: true, organizationId: "o", apiKeyId: "key1", scopes: ["badge:manage"] }); });

it("publishes a badge labelled with the environment name and returns its URL and markdown", async () => {
  const res = await put({ repository: "acme/api", environment: "production" });
  expect(res.status).toBe(201);
  const { data } = await res.json() as { data: { url: string; markdown: string; label: string } };
  expect(data.label).toBe("Production");
  expect(data.url).toMatch(/^https:\/\/visionxixlabs\.com\/api\/badges\/[A-Za-z0-9_-]{32}\.svg$/);
  expect(data.markdown).toBe(`![Production](${data.url})`);
  expect(m.audit).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ kind: "deployment_badge.created", subjectId: "acme/api@production" }));
  expect(JSON.stringify(m.audit.mock.calls)).not.toContain(data.url.split("/").pop()!.replace(".svg", ""));
});

it("returns the existing badge, relabels it, or rotates it to a new URL", async () => {
  m.find.mockResolvedValueOnce(existing);
  expect(await (await put({ repository: "acme/api", environment: "production" })).json()).toMatchObject({ data: { url: `https://visionxixlabs.com/api/badges/${existing.token}.svg` } });
  expect(m.create).not.toHaveBeenCalled();
  m.find.mockResolvedValueOnce(existing);
  m.update.mockResolvedValueOnce({ ...existing, label: "Prod EU" });
  expect(await (await put({ repository: "acme/api", environment: "production", label: "Prod EU" })).json()).toMatchObject({ data: { label: "Prod EU" } });
  m.find.mockResolvedValueOnce(existing);
  const rotated = await (await put({ repository: "acme/api", environment: "production", rotate: true })).json() as { data: { url: string; label: string } };
  expect(rotated.data.url).not.toContain(existing.token);
  expect(rotated.data.label).toBe("Production");
  expect(m.update).toHaveBeenLastCalledWith({ where: { id: "b1" }, data: { revokedAt: expect.any(Date) } });
});

it("refuses non-admin keys, bad labels and unknown environments", async () => {
  m.owner.mockResolvedValueOnce({ userId: "u2", role: "member" });
  expect((await put({ repository: "acme/api", environment: "production" })).status).toBe(403);
  expect((await put({ repository: "acme/api", environment: "production", label: "<script>" })).status).toBe(422);
  m.env.mockResolvedValueOnce(null);
  expect((await put({ repository: "acme/api", environment: "nope" })).status).toBe(404);
  expect(m.create).not.toHaveBeenCalled();
});

it("lists and revokes badges", async () => {
  m.many.mockResolvedValueOnce([existing]);
  const list = await (await GET(new NextRequest("https://visionxixlabs.com/api/v1/badges", { headers: { authorization: "Bearer k" } }))).json();
  expect(list).toMatchObject({ ok: true, data: [{ repository: "acme/api", environment: "production", label: "Production" }] });
  const del = await DELETE(new NextRequest("https://visionxixlabs.com/api/v1/badges?repository=acme/api&environment=production", { method: "DELETE", headers: { authorization: "Bearer k" } }));
  expect(del.status).toBe(200);
  expect(m.updateMany).toHaveBeenCalledWith({ where: { organizationId: "o", environmentId: "env_prod", repositoryFullName: "acme/api", revokedAt: null }, data: { revokedAt: expect.any(Date) } });
  m.updateMany.mockResolvedValueOnce({ count: 0 });
  expect((await DELETE(new NextRequest("https://visionxixlabs.com/api/v1/badges?repository=acme/api&environment=production", { method: "DELETE", headers: { authorization: "Bearer k" } }))).status).toBe(404);
});
