import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
/* eslint-disable @typescript-eslint/no-explicit-any */
const m = vi.hoisted(() => ({
  services: vi.fn(), envs: vi.fn(), samples: vi.fn(), targets: vi.fn(), slots: vi.fn(), record: vi.fn((..._a: any[]) => Promise.resolve({ ok: true, data: { recorded: 1 } })),
}));
vi.mock("@/lib/db", () => ({ prisma: {
  watchService: { findMany: m.services }, environment: { findMany: m.envs }, watchSample: { findMany: m.samples },
  hostingTarget: { findMany: m.targets }, hostingSlotSample: { findMany: m.slots },
} }));
vi.mock("../sloSampleStore", () => ({ recordSloSamples: (...a: any[]) => m.record(...a) }));

const { syncAutoSlo } = await import("../autoSamplesServer");
const now = new Date("2026-12-08T13:20:00Z");

beforeEach(() => { vi.clearAllMocks(); });

describe("syncAutoSlo", () => {
  it("records Watch and Hosting counts only for SLO-tagged environments", async () => {
    m.services.mockResolvedValue([
      { id: "s1", organizationId: "o", name: "checkout", environmentId: "prod", hostingAppId: "app" },
      { id: "s2", organizationId: "o", name: "docs", environmentId: "stage", hostingAppId: null },
    ]);
    m.envs.mockResolvedValue([{ id: "prod", organizationId: "o", slug: "production", tags: ["slo:99.9"] }, { id: "stage", organizationId: "o", slug: "staging", tags: [] }]);
    m.samples.mockResolvedValue([{ at: new Date("2026-12-08T13:05:00Z"), ok: false }]);
    m.targets.mockResolvedValue([{ serverId: "srv", slot: "blue" }]);
    m.slots.mockResolvedValue([{ at: new Date("2026-12-08T13:01:00Z"), requests: 10, status5xx: 1 }]);
    const r = await syncAutoSlo(now);
    expect(m.record).toHaveBeenCalledTimes(1);
    expect(m.record.mock.calls[0][0]).toMatchObject({ organizationId: "o", environmentSlug: "production", samples: [{ service: "checkout (V19 Watch)", good: 9, total: 11 }] });
    expect(r).toEqual({ environments: 1, recorded: 1, failed: 0, deferred: 0 });
  });

  it("keeps going when one environment fails", async () => {
    m.services.mockResolvedValue([
      { id: "a", organizationId: "o", name: "a", environmentId: "e1", hostingAppId: null },
      { id: "b", organizationId: "o", name: "b", environmentId: "e2", hostingAppId: null },
    ]);
    m.envs.mockResolvedValue([{ id: "e1", organizationId: "o", slug: "one", tags: ["slo:99"] }, { id: "e2", organizationId: "o", slug: "two", tags: ["slo:99"] }]);
    m.samples.mockImplementation((q: any) => q.where.serviceId === "a" ? Promise.reject(new Error("db")) : Promise.resolve([{ at: new Date("2026-12-08T13:05:00Z"), ok: true }]));
    const r = await syncAutoSlo(now);
    expect(r).toMatchObject({ environments: 1, failed: 1 });
  });
});
