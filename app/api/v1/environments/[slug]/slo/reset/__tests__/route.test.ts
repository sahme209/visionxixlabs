// @vitest-environment node
import { beforeEach, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
const now = Date.now();
const hourAgo = (h: number) => new Date(Math.floor(now / 3_600_000) * 3_600_000 - h * 3_600_000);
const m = vi.hoisted(() => ({
  auth: vi.fn(),
  owner: vi.fn(async (): Promise<unknown> => ({ userId: "u1", role: "admin" })),
  env: vi.fn(async (): Promise<unknown> => ({ id: "env_prod", tier: "prod", tags: ["slo:99.9"] })),
  samples: vi.fn(async (): Promise<unknown[]> => []),
  resets: vi.fn(async (): Promise<unknown[]> => []),
  create: vi.fn(async (): Promise<unknown> => ({})),
  audit: vi.fn(async () => true),
  webhook: vi.fn(async () => ({})),
}));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/security/authenticateApiKey", () => ({ authenticateApiKey: m.auth }));
vi.mock("@/lib/security/apiKeyOwner", () => ({ resolveApiKeyOwner: m.owner }));
vi.mock("@/lib/releaseops/auditEventResponder", () => ({ appendAuditEvent: m.audit }));
vi.mock("@/lib/webhooks/dispatchWebhookEvent", () => ({ dispatchWebhookEvent: m.webhook }));
vi.mock("@/lib/db", () => ({ prisma: { environment: { findFirst: m.env }, sloSample: { findMany: m.samples }, sloBudgetReset: { findMany: m.resets, create: m.create } } }));
import { POST } from "../route";

const post = (body: unknown, slug = "production") => POST(new NextRequest(`https://x.test/api/v1/environments/${slug}/slo/reset`, { method: "POST", headers: { authorization: "Bearer k" }, body: JSON.stringify(body) }), { params: Promise.resolve({ slug }) });
const reason = "Bad cache config rolled back in PR 812";
const spent = [{ service: "api", hourStart: hourAgo(5), good: 99_000, total: 100_000 }];
beforeEach(() => {
  vi.clearAllMocks();
  m.auth.mockResolvedValue({ ok: true, organizationId: "o", apiKeyId: "key1", scopes: ["slo:manage"] });
  m.samples.mockResolvedValue(spent);
  m.resets.mockResolvedValue([]);
});

it("needs slo:manage and an owner or admin key", async () => {
  m.auth.mockResolvedValueOnce({ ok: false, reason: "insufficient_scope", httpStatus: 403, requiredScope: "slo:manage" });
  expect((await post({ service: "api", reason })).status).toBe(403);
  expect(m.auth).toHaveBeenCalledWith(expect.objectContaining({ requiredScope: "slo:manage" }));
  m.owner.mockResolvedValueOnce({ userId: "u2", role: "member" });
  const r = await post({ service: "api", reason });
  expect(r.status).toBe(403);
  expect((await r.json()).error).toBe("slo_admin_only");
  expect(m.create).not.toHaveBeenCalled();
});

it("resets an exhausted budget, records who and why, audits and notifies, and production deploys go ahead", async () => {
  m.resets.mockImplementation(async () => (m.create.mock.calls.length ? [{ service: "api", resetAt: new Date(now - 1000), reason, userId: "u1" }] : []));
  const r = await post({ service: "api", reason });
  expect(r.status).toBe(201);
  expect((await r.json()).data).toMatchObject({ environment: "production", service: "api", wasExhausted: true, verdict: "no_data", deploysBlocked: false });
  expect(m.create).toHaveBeenCalledWith({ data: expect.objectContaining({ organizationId: "o", environmentId: "env_prod", service: "api", reason, apiKeyId: "key1", userId: "u1" }) });
  expect(m.audit).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ kind: "slo.budget_reset", actorUserId: "u1", summary: expect.stringContaining("it was exhausted") }));
  expect(m.webhook).toHaveBeenCalledWith(expect.objectContaining({ eventKind: "slo.budget_reset", data: expect.objectContaining({ environment: "production", service: "api", wasExhausted: true }) }));
});

it("allows one reset a day per service", async () => {
  m.resets.mockResolvedValue([{ service: "api", resetAt: new Date(now - 3 * 3_600_000), reason, userId: "u1" }]);
  const r = await post({ service: "api", reason });
  expect(r.status).toBe(429);
  expect(await r.json()).toMatchObject({ error: "reset_too_soon", retryAfter: expect.any(String) });
  expect(m.create).not.toHaveBeenCalled();
});

it("refuses a weak reason, an unknown service, an environment without an SLO, and fails closed on storage errors", async () => {
  expect((await post({ service: "api", reason: "fixed" })).status).toBe(422);
  expect((await post({ service: "billing", reason })).status).toBe(404);
  m.env.mockResolvedValueOnce({ id: "env_dev", tier: "dev", tags: [] });
  expect((await post({ service: "api", reason })).status).toBe(409);
  m.env.mockResolvedValueOnce(null);
  expect((await post({ service: "api", reason })).status).toBe(404);
  m.samples.mockRejectedValueOnce(new Error("down"));
  expect((await post({ service: "api", reason })).status).toBe(503);
  m.create.mockRejectedValueOnce(new Error("down"));
  expect((await post({ service: "api", reason })).status).toBe(503);
  expect(m.audit).not.toHaveBeenCalled();
});
