// @vitest-environment node
import { beforeEach, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
const m = vi.hoisted(() => ({ session: vi.fn(), envs: vi.fn(), execs: vi.fn(), repos: vi.fn(async () => [] as unknown[]), policies: vi.fn(async () => [] as unknown[]) }));
vi.mock("@/lib/desktop/resolveRequestDesktopSession", () => ({ resolveRequestDesktopSession: m.session }));
vi.mock("@/lib/db", () => ({ prisma: { environment: { findMany: m.envs }, deploymentExecution: { findMany: m.execs }, tenant: { findMany: async () => [{ slug: "retired" }] }, repository: { findMany: m.repos }, branchEnvironmentPolicy: { findMany: m.policies } } }));
vi.mock("@/lib/connectors/github/resolveTenantScopedToken", () => ({ parseRepositoryFullName: (s: string) => { const [owner, repo] = s.split("/"); return owner && repo ? { owner, repo } : null; }, resolveTenantScopedToken: async () => ({ ok: true, token: "t" }) }));
vi.mock("@/lib/connectors/github/githubWriteClient", () => ({ resolveGitReference: async () => ({ ok: true, data: { commitSha: "a".repeat(40) } }) }));
vi.mock("server-only", () => ({}));
import { GET } from "../route";

const C = "a".repeat(40);
const get = (q: string) => GET(new NextRequest(`http://localhost/api/desktop/environments/fan-out?${q}`));
beforeEach(() => {
  vi.clearAllMocks();
  m.session.mockResolvedValue({ organizationId: "o", userId: "u" });
  m.envs.mockResolvedValue([{ id: "c", name: "Canary", tier: "prod", tags: ["tenant:internal", "ring:0"] }, { id: "a", name: "Mercy", tier: "prod", tags: ["tenant:mercy", "ring:1"] }]);
  m.execs.mockResolvedValue([{ id: "e1", environmentId: "c", status: "completed", conclusion: "success", createdAt: new Date() }]);
});

it("reports ring progress for one commit, scoped to the workspace", async () => {
  const res = await get(`selector=tenant:*&repositoryFullName=acme/ehr&commit=${C}`);
  expect(res.status).toBe(200);
  expect((await res.json()).data).toMatchObject({ nextRing: 1, complete: false, rings: [{ ring: 0, state: "done" }, { ring: 1, state: "ready" }] });
  expect(m.execs).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ organizationId: "o", repositoryFullName: "acme/ehr" }) }));
});

it("validates input and needs a desktop session", async () => {
  expect((await get(`selector=tenant:*&repositoryFullName=acme/ehr&commit=main`)).status).toBe(400);
  expect((await get(`selector=tenant&repositoryFullName=acme/ehr&commit=${C}`)).status).toBe(400);
  m.session.mockResolvedValueOnce(null);
  expect((await get(`selector=tenant:*&repositoryFullName=acme/ehr&commit=${C}`)).status).toBe(401);
});

it("leaves archived tenants out of the rollout", async () => {
  m.envs.mockResolvedValue([{ id: "c", name: "Canary", tier: "prod", tags: ["tenant:internal", "ring:0"] }, { id: "r", name: "Retired", tier: "prod", tags: ["tenant:retired", "ring:0"] }]);
  const body = await (await get(`selector=tenant:*&repositoryFullName=acme/ehr&commit=${C}`)).json();
  expect(body.data.matched).toBe(1);
});

it("promotes from the environment a production ring's policy requires, and names it when it hasn't run the commit (DP08c)", async () => {
  m.envs.mockResolvedValue([{ id: "stage", name: "Staging", tier: "stage", tags: [] }, { id: "p", name: "Acme prod", tier: "prod", tags: ["tenant:acme", "ring:0"] }]);
  m.repos.mockResolvedValue([{ id: "repo1", remoteOwner: "acme", remoteName: "ehr" }]);
  m.policies.mockResolvedValue([{ environmentId: "p", branchPattern: "v*", priority: 1, requirePromotionFromEnvironmentId: "stage" }]);
  m.execs.mockResolvedValue([]);
  const waiting = await (await get("selector=tenant:*&repositoryFullName=acme/ehr&ref=v1.4.0&refKind=tag")).json();
  expect(waiting.data.rings[0].environments[0]).toMatchObject({ state: "waiting", waitingFor: "promotion_source_missing", detail: expect.stringContaining("to Staging successfully first") });
  m.execs.mockResolvedValue([{ id: "s1", environmentId: "stage", status: "completed", conclusion: "success", createdAt: new Date(), sourceCommitSha: C, artifactDigest: "sha256:aa" }]);
  const ready = await (await get("selector=tenant:*&repositoryFullName=acme/ehr&ref=v1.4.0&refKind=tag")).json();
  expect(ready.data.rings[0].environments[0]).toMatchObject({ state: "ready", promotion: { fromEnvironmentId: "stage", fromEnvironmentName: "Staging", executionId: "s1" } });
  expect(m.policies).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ organizationId: "o", repositoryId: "repo1", enabled: true }) }));
});
