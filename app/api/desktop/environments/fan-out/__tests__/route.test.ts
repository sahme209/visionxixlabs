// @vitest-environment node
import { beforeEach, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
const m = vi.hoisted(() => ({ session: vi.fn(), envs: vi.fn(), execs: vi.fn() }));
vi.mock("@/lib/desktop/resolveRequestDesktopSession", () => ({ resolveRequestDesktopSession: m.session }));
vi.mock("@/lib/db", () => ({ prisma: { environment: { findMany: m.envs }, deploymentExecution: { findMany: m.execs }, tenant: { findMany: async () => [{ slug: "retired" }] } } }));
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
