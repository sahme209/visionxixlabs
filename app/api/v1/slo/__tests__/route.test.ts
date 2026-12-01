// @vitest-environment node
import { beforeEach, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
const now = Date.now();
const hourAgo = (h: number) => new Date(Math.floor(now / 3_600_000) * 3_600_000 - h * 3_600_000);
const m = vi.hoisted(() => ({ auth: vi.fn(), envs: vi.fn(), samples: vi.fn(), resets: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/security/authenticateApiKey", () => ({ authenticateApiKey: m.auth }));
vi.mock("@/lib/db", () => ({ prisma: { environment: { findMany: m.envs }, sloSample: { findMany: m.samples }, sloBudgetReset: { findMany: m.resets } } }));
import { GET } from "../route";

const get = () => GET(new NextRequest("https://x.test/api/v1/slo", { headers: { authorization: "Bearer k" } }));
beforeEach(() => {
  vi.clearAllMocks();
  m.auth.mockResolvedValue({ ok: true, organizationId: "o", apiKeyId: "key1", scopes: ["slo:report"] });
  m.envs.mockResolvedValue([
    { id: "e1", slug: "production", tier: "prod", tags: ["slo:99.9"] },
    { id: "e2", slug: "staging", tier: "staging", tags: ["slo:99", "slo-window:7"] },
    { id: "e3", slug: "dev", tier: "dev", tags: [] },
  ]);
  m.samples.mockImplementation(async (a: { where: { environmentId: string } }) => (a.where.environmentId === "e1" ? [{ service: "api", hourStart: hourAgo(3), good: 99_000, total: 100_000 }] : [{ service: "web", hourStart: hourAgo(3), good: 1000, total: 1000 }]));
  m.resets.mockResolvedValue([]);
});

it("needs slo:report", async () => {
  m.auth.mockResolvedValueOnce({ ok: false, reason: "insufficient_scope", httpStatus: 403, requiredScope: "slo:report" });
  expect((await get()).status).toBe(403);
  expect(m.auth).toHaveBeenCalledWith(expect.objectContaining({ requiredScope: "slo:report" }));
});

it("lists only SLO environments, worst first, with each service's budget left and whether deploys are held", async () => {
  const body = await (await get()).json();
  expect(body.data.environments.map((e: { environment: string }) => e.environment)).toEqual(["production", "staging"]);
  const prod = body.data.environments[0];
  expect(prod).toMatchObject({ verdict: "exhausted", deploysBlocked: true, target: 0.999, windowDays: 30 });
  expect(prod.services[0]).toMatchObject({ service: "api", remainingBudgetPercent: -900, lastResetAt: null });
  expect(body.data.environments[1]).toMatchObject({ verdict: "healthy", windowDays: 7, deploysBlocked: false });
});

it("shows an environment whose samples can't be read as unavailable, and 503s when environments can't be read", async () => {
  m.samples.mockRejectedValueOnce(new Error("down"));
  const body = await (await get()).json();
  expect(body.data.environments[0]).toMatchObject({ environment: "production", verdict: "unavailable" });
  m.envs.mockRejectedValueOnce(new Error("down"));
  expect((await get()).status).toBe(503);
});

it("reports the last reset per service", async () => {
  m.resets.mockImplementation(async (a: { where: { environmentId: string } }) => (a.where.environmentId === "e1" ? [{ service: "*", resetAt: hourAgo(1), reason: "Provider outage over", userId: "u1" }] : []));
  const prod = (await (await get()).json()).data.environments.find((e: { environment: string }) => e.environment === "production");
  expect(prod.services).toEqual([]);
  expect(prod.verdict).toBe("no_data");
  expect(prod.resets).toEqual([{ service: "*", resetAt: hourAgo(1).toISOString(), reason: "Provider outage over" }]);
});
