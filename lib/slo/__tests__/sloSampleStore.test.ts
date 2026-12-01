import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  env: vi.fn(),
  upsert: vi.fn((a: unknown) => a),
  tx: vi.fn(async (ops: unknown[]) => ops),
  samples: vi.fn(async (): Promise<unknown[]> => []),
  recent: vi.fn(async (): Promise<unknown> => null),
  already: vi.fn(async (): Promise<unknown> => null),
  audit: vi.fn(async () => true),
  webhook: vi.fn(async () => ({})),
}));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => ({ prisma: { environment: { findFirst: m.env }, sloSample: { upsert: m.upsert, findMany: m.samples }, $transaction: m.tx, deploymentExecution: { findFirst: m.recent }, auditEvent: { findFirst: m.already } } }));
vi.mock("@/lib/releaseops/auditEventResponder", () => ({ appendAuditEvent: m.audit }));
vi.mock("@/lib/webhooks/dispatchWebhookEvent", () => ({ dispatchWebhookEvent: m.webhook }));

import { recordSloSamples } from "../sloSampleStore";

const now = new Date("2026-12-01T12:30:00Z");
const h = (n: number) => new Date(Date.UTC(2026, 11, 1, 12) - n * 3_600_000);

describe("recordSloSamples", () => {
  beforeEach(() => { vi.clearAllMocks(); m.env.mockResolvedValue({ id: "env_p", slug: "prod", tier: "prod", tags: ["slo:99.9"] }); });

  it("refuses an unknown environment or one without an SLO", async () => {
    m.env.mockResolvedValueOnce(null);
    expect(await recordSloSamples({ organizationId: "o", environmentSlug: "prod", samples: [{ service: "api", hourStart: h(0), good: 1, total: 1 }], now })).toMatchObject({ ok: false, status: 404 });
    m.env.mockResolvedValueOnce({ id: "env_p", slug: "prod", tier: "prod", tags: [] });
    expect(await recordSloSamples({ organizationId: "o", environmentSlug: "prod", samples: [{ service: "api", hourStart: h(0), good: 1, total: 1 }], now })).toMatchObject({ ok: false, status: 409, error: "slo_not_configured" });
    expect(m.tx).not.toHaveBeenCalled();
  });

  it("upserts each hour scoped to the workspace and environment", async () => {
    const r = await recordSloSamples({ organizationId: "o", environmentSlug: "prod", samples: [{ service: "api", hourStart: h(1), good: 990, total: 1000 }], now });
    expect(r).toMatchObject({ ok: true, data: { recorded: 1, rollbackRecommended: null } });
    expect(m.upsert).toHaveBeenCalledWith(expect.objectContaining({ where: { organizationId_environmentId_service_hourStart: { organizationId: "o", environmentId: "env_p", service: "api", hourStart: h(1) } }, update: { good: 990, total: 1000 } }));
  });

  it("recommends rolling back a deployment that finished just before a fast burn, alerting once", async () => {
    m.samples.mockResolvedValue([{ service: "api", hourStart: h(0), good: 900, total: 1000 }]);
    m.recent.mockResolvedValue({ id: "dep_1", repositoryFullName: "acme/api", sourceCommitSha: "abcdef1234567890" });
    const r = await recordSloSamples({ organizationId: "o", environmentSlug: "prod", samples: [{ service: "api", hourStart: h(0), good: 900, total: 1000 }], now });
    expect(r).toMatchObject({ ok: true, data: { rollbackRecommended: { deploymentExecutionId: "dep_1", services: ["api"] } } });
    expect(m.recent).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ organizationId: "o", environmentId: "env_p", conclusion: "success" }) }));
    expect(m.audit).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ kind: "release.error_budget_burn", subjectId: "dep_1" }));
    expect(m.webhook).toHaveBeenCalledWith(expect.objectContaining({ organizationId: "o", eventKind: "deployment.error_budget_burn", data: expect.objectContaining({ deploymentExecutionId: "dep_1", services: ["api"] }) }));
    m.already.mockResolvedValueOnce({ id: "a1" });
    vi.mocked(m.webhook).mockClear();
    await recordSloSamples({ organizationId: "o", environmentSlug: "prod", samples: [{ service: "api", hourStart: h(0), good: 900, total: 1000 }], now });
    expect(m.webhook).not.toHaveBeenCalled();
  });

  it("returns 503 when storage fails, without alerting", async () => {
    m.tx.mockRejectedValueOnce(new Error("down"));
    expect(await recordSloSamples({ organizationId: "o", environmentSlug: "prod", samples: [{ service: "api", hourStart: h(0), good: 1, total: 1 }], now })).toMatchObject({ ok: false, status: 503 });
    expect(m.webhook).not.toHaveBeenCalled();
  });
});
