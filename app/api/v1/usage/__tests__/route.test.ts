// @vitest-environment node
import { beforeEach, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
const m = vi.hoisted(() => ({
  auth: vi.fn(),
  findMany: vi.fn<(q: unknown) => Promise<unknown[]>>(async () => []),
  queryRaw: vi.fn(async (): Promise<unknown[]> => []),
}));
vi.mock("@/lib/security/authenticateApiKey", () => ({ authenticateApiKey: m.auth }));
vi.mock("@/lib/db", () => ({ prisma: { usageEvent: { findMany: m.findMany }, $queryRaw: m.queryRaw } }));
import { GET } from "../route";

const get = (qs = "") => GET(new NextRequest(`https://visionxixlabs.com/api/v1/usage${qs}`, { headers: { authorization: "Bearer k" } }));
const row = { id: "u1", createdAt: new Date("2026-12-03T10:00:00Z"), provider: "anthropic", model: "claude", billingStatus: "settled", inputTokens: 1200, outputTokens: 300, billedCents: 4 };
beforeEach(() => { vi.clearAllMocks(); m.auth.mockResolvedValue({ ok: true, organizationId: "org_a", apiKeyId: "key1", scopes: ["usage:read"] }); });

it("requires the usage:read scope and refuses keys without it", async () => {
  m.auth.mockResolvedValueOnce({ ok: false, httpStatus: 403, reason: "missing_scope" });
  const res = await get();
  expect(res.status).toBe(403);
  expect(m.auth).toHaveBeenCalledWith(expect.objectContaining({ requiredScope: "usage:read" }));
  expect(m.findMany).not.toHaveBeenCalled();
});

it("returns this workspace's usage records, without prompts, people or provider costs", async () => {
  m.findMany.mockResolvedValueOnce([row]);
  const res = await get("?month=2026-12");
  expect(res.status).toBe(200);
  expect(res.headers.get("cache-control")).toBe("private, no-store");
  const { data } = await res.json() as { data: { month: string; rows: Array<Record<string, unknown>> } };
  expect(data.month).toBe("2026-12");
  expect(data.rows[0]).toEqual({ id: "u1", createdAt: "2026-12-03T10:00:00.000Z", provider: "anthropic", model: "claude", status: "settled", inputTokens: 1200, outputTokens: 300, settledCents: 4 });
  const query = m.findMany.mock.calls[0][0] as unknown as { where: { organizationId: string }; select: Record<string, true> };
  expect(query.where.organizationId).toBe("org_a");
  expect(Object.keys(query.select)).not.toContain("costCents");
  expect(Object.keys(query.select)).not.toContain("triggeredBy");
  expect(Object.keys(query.select)).not.toContain("metadata");
});

it("exports a records page as a formula-safe CSV", async () => {
  m.findMany.mockResolvedValueOnce([{ ...row, model: "=HYPERLINK(1)" }]);
  const res = await get("?month=2026-12&format=csv");
  expect(res.headers.get("content-type")).toContain("text/csv");
  expect(res.headers.get("content-disposition")).toContain("v19-usage-2026-12-page-1.csv");
  expect(await res.text()).toContain(`"'=HYPERLINK(1)"`);
});

it("returns monthly analytics by day and model", async () => {
  const res = await get("?view=analytics&month=2026-12");
  expect(res.status).toBe(200);
  expect(m.queryRaw).toHaveBeenCalled();
  const { data } = await res.json() as { data: { month: string; group: string } };
  expect(data).toMatchObject({ month: "2026-12", group: "model" });
});

it("refuses bad filters with a 400 and touches nothing", async () => {
  for (const qs of ["?view=raw", "?view=analytics&format=csv", "?format=xlsx", "?month=1999-01", "?offset=7"]) {
    const res = await get(qs);
    expect(res.status, qs).toBe(400);
  }
  expect(m.findMany).not.toHaveBeenCalled();
});

it("answers 503 when the ledger can't be read", async () => {
  m.findMany.mockRejectedValueOnce(new Error("db down"));
  expect((await get()).status).toBe(503);
});
