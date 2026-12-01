// @vitest-environment node
import { beforeEach, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
const m = vi.hoisted(() => ({
  auth: vi.fn(),
  env: vi.fn(async (): Promise<{ id: string } | null> => ({ id: "env_prod" })),
  many: vi.fn(async (): Promise<unknown[]> => []),
}));
vi.mock("@/lib/security/authenticateApiKey", () => ({ authenticateApiKey: m.auth }));
vi.mock("@/lib/releaseops/governedDeploy", () => ({ runGovernedDeploy: vi.fn() }));
vi.mock("@/lib/db", () => ({ prisma: { environment: { findFirst: m.env }, deploymentExecution: { findMany: m.many } } }));
import { GET } from "../route";

const get = (q: string) => GET(new NextRequest(`http://localhost/api/v1/deployments?${q}`, { headers: { authorization: "Bearer k" } }));
beforeEach(() => { vi.clearAllMocks(); m.auth.mockResolvedValue({ ok: true, organizationId: "o", apiKeyId: "key1", scopes: ["deploy:annotate"] }); });

it("finds the newest deployments carrying a tag, in one environment when asked", async () => {
  m.many.mockResolvedValueOnce([{ id: "d2", environmentId: "env_prod", repositoryFullName: "acme/api", sourceRef: "main", sourceCommitSha: "abc", status: "completed", conclusion: "success", tags: ["release:2.4", "Bad Tag"], createdAt: new Date("2026-12-01T10:00:00Z"), completedAt: null }]);
  const res = await get("tag=Release:2.4&environment=production&limit=500");
  expect(res.status).toBe(200);
  expect(await res.json()).toMatchObject({ ok: true, data: [{ id: "d2", tags: ["release:2.4"], createdAt: "2026-12-01T10:00:00.000Z", completedAt: null }] });
  expect(m.many).toHaveBeenCalledWith(expect.objectContaining({ where: { organizationId: "o", tags: { has: "release:2.4" }, environmentId: "env_prod" }, take: 100, orderBy: { createdAt: "desc" } }));
});

it("needs a valid tag, a known environment and the annotate scope", async () => {
  expect((await get("")).status).toBe(422);
  expect((await get("tag=has%20space")).status).toBe(422);
  m.env.mockResolvedValueOnce(null);
  expect((await get("tag=hotfix&environment=nope")).status).toBe(404);
  expect(m.auth).toHaveBeenCalledWith(expect.objectContaining({ requiredScope: "deploy:annotate" }));
  expect(m.many).not.toHaveBeenCalled();
});
