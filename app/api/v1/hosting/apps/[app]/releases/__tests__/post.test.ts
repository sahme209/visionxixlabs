// @vitest-environment node
import { beforeEach, expect, it, vi } from "vitest";
import { NextRequest, NextResponse } from "next/server";
const m = vi.hoisted(() => ({
  auth: vi.fn(),
  actor: vi.fn(async (): Promise<unknown> => ({ ok: true, actor: { organizationId: "o", userId: "u1", capabilities: ["deploy:execute"], via: "api_key", apiKeyId: "key1" } })),
  deploy: vi.fn(),
  approval: vi.fn(async () => "dar_1"),
  app: vi.fn(async (): Promise<unknown> => ({ id: "app1", slug: "web", repositoryFullName: "acme/web" })),
  targets: vi.fn(async () => [{ id: "t-prod", environmentId: "env_prod" }, { id: "t-stage", environmentId: "env_stage" }]),
  envs: vi.fn(async () => [{ id: "env_prod", name: "Production", slug: "production", tier: "prod" }, { id: "env_stage", name: "Staging", slug: "staging", tier: "stage" }]),
  rollout: vi.fn(),
}));
vi.mock("@/lib/security/authenticateApiKey", () => ({ authenticateApiKey: m.auth }));
vi.mock("@/lib/desktop/apiKeyDeployAuthority", () => ({ hasExplicitDeployScope: (s: string[]) => s.includes("deploy:request"), resolveApiKeyDeployActor: m.actor, createApiKeyGithubWriteGuard: vi.fn() }));
vi.mock("@/lib/releaseops/governedDeploy", () => ({ runGovernedDeploy: m.deploy }));
vi.mock("@/lib/releaseops/apiKeyDeployApproval", () => ({ requestApiKeyDeployApproval: m.approval }));
vi.mock("@/lib/hosting/hostingApiStore", () => ({ listHostingReleases: vi.fn() }));
vi.mock("@/lib/db", () => ({ prisma: { hostingApp: { findFirst: m.app }, hostingTarget: { findMany: m.targets }, environment: { findMany: m.envs }, hostingRollout: { findFirst: m.rollout } } }));
import { POST } from "../route";

const params = { params: Promise.resolve({ app: "web" }) };
const post = (body: unknown, key = "vxl-0123456789") => POST(new NextRequest("https://visionxixlabs.com/api/v1/hosting/apps/web/releases", { method: "POST", headers: { authorization: "Bearer k", ...(key ? { "idempotency-key": key } : {}) }, body: JSON.stringify(body) }), params);
const liveRows: Record<string, unknown> = {
  "t-prod": { id: "rel_a", executionId: "exe_a", commitSha: "a".repeat(40), branch: "main" },
  "t-stage": { id: "rel_b", executionId: "exe_b", commitSha: "b".repeat(40), branch: "main" },
};

beforeEach(() => {
  vi.clearAllMocks();
  m.auth.mockResolvedValue({ ok: true, organizationId: "o", apiKeyId: "key1", scopes: ["deploy:request"] });
  m.rollout.mockImplementation(async (q: { where: { targetId?: string; executionId?: string } }) => q.where.targetId ? liveRows[q.where.targetId] ?? null : { id: "rel_new", commitSha: "b".repeat(40) });
});

it("promotes staging's release to production through the governed deploy, never with a bypass", async () => {
  m.deploy.mockResolvedValueOnce(NextResponse.json({ ok: true, data: { execution: { id: "exe_new" } } }));
  const res = await post({ to: "production" });
  expect(res.status).toBe(200);
  const sent = await (m.deploy.mock.calls[0][0] as Request).json();
  expect(sent).toEqual({ repositoryFullName: "acme/web", environmentId: "env_prod", sourceRef: "main", sourceKind: "branch", promotedFromExecutionId: "exe_b" });
  expect((m.deploy.mock.calls[0][0] as Request).headers.get("idempotency-key")).toBe("vxl-0123456789");
  expect(await res.json()).toMatchObject({ ok: true, data: { kind: "promote", environment: "Production", fromEnvironment: "Staging", executionId: "exe_new", releaseId: "rel_new", message: expect.stringContaining("from Staging to Production") } });
});

it("asks for approval in the owner's name and says so in plain words", async () => {
  m.deploy.mockResolvedValueOnce(NextResponse.json({ ok: false, error: "deploy_approval_required", commitSha: "b".repeat(40), requiredApprovals: 1 }, { status: 409 }));
  const res = await post({ to: "production" });
  expect(res.status).toBe(409);
  expect(await res.json()).toMatchObject({ error: "deploy_approval_required", approvalRequestId: "dar_1", message: expect.stringContaining("Production needs 1 approval") });
  expect(m.approval).toHaveBeenCalledWith(expect.objectContaining({ environmentId: "env_prod", userId: "u1", apiKeyId: "key1", via: "from the terminal (vxl host promote)" }));
});

it("redeploys the branch live in an environment and refuses what it can't plan", async () => {
  m.deploy.mockResolvedValueOnce(NextResponse.json({ ok: true, data: { execution: { id: "exe_new" } } }));
  expect((await post({ environment: "staging" })).status).toBe(200);
  expect(await (m.deploy.mock.calls[0][0] as Request).json()).toEqual({ repositoryFullName: "acme/web", environmentId: "env_stage", sourceRef: "main", sourceKind: "branch" });
  const same = await post({ to: "staging", from: "staging" });
  expect(same.status).toBe(409);
  expect(await same.json()).toMatchObject({ error: "same_environment" });
  expect((await post({ to: "qa" })).status).toBe(404);
  expect(m.deploy).toHaveBeenCalledTimes(1);
});

it("needs an explicit deploy scope, an idempotency key and exactly one of to/environment", async () => {
  m.auth.mockResolvedValueOnce({ ok: true, organizationId: "o", apiKeyId: "key1", scopes: ["*"] });
  expect((await post({ to: "production" })).status).toBe(403);
  expect((await post({ to: "production" }, "")).status).toBe(400);
  expect((await post({ to: "production", environment: "staging" })).status).toBe(422);
  expect((await post({})).status).toBe(422);
  expect(m.deploy).not.toHaveBeenCalled();
});
