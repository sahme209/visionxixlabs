import { beforeEach, describe, expect, it, vi } from "vitest";

const queryRaw = vi.fn();
const usageDays = vi.fn();
const rollouts = vi.fn();
const app = vi.fn();
vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => ({
  prisma: {
    hostingApp: { findFirst: (a: unknown) => app(a) },
    hostingTarget: { findMany: async () => [{ slot: "web-prod", environmentId: "e-prod" }, { slot: "web-stage", environmentId: "e-stage" }] },
    environment: { findMany: async () => [{ id: "e-stage", name: "Staging", tier: "stage" }, { id: "e-prod", name: "Production", tier: "prod" }] },
    hostingRollout: { findMany: (a: { distinct?: unknown }) => (a.distinct ? Promise.resolve([{ slot: "web-pr-4" }]) : rollouts(a)) },
    hostingUsageDay: { findMany: (a: unknown) => usageDays(a), findFirst: async () => ({ day: new Date("2026-10-01T00:00:00Z") }) },
    hostingSlotSample: { findFirst: async () => ({ at: new Date("2026-12-01T10:00:00Z") }) },
    $queryRaw: (...a: unknown[]) => queryRaw(...a),
  },
}));

const now = new Date("2026-12-08T06:00:00Z");

describe("appUsage", () => {
  beforeEach(() => {
    for (const f of [queryRaw, usageDays, rollouts, app]) f.mockReset();
    app.mockResolvedValue({ id: "app1" });
    rollouts.mockResolvedValue([{ slot: "web-prod", kind: "release", status: "healthy", createdAt: new Date("2026-12-07T10:00:00Z"), buildStats: { seconds: 120 } }]);
  });

  it("refuses another workspace's app and odd ids", async () => {
    const { appUsage } = await import("../hostingUsageStore");
    app.mockResolvedValue(null);
    expect(await appUsage("org", "app1", "7d", now)).toBeNull();
    expect(await appUsage("org", "../x", "7d", now)).toBeNull();
  });

  it("takes recent days from samples and older days from daily totals, production first and previews last", async () => {
    const { appUsage } = await import("../hostingUsageStore");
    queryRaw.mockResolvedValue([
      { slot: "web-prod", day: new Date("2026-12-07T00:00:00Z"), requests: BigInt(400), bytesOut: 4000, status4xx: BigInt(2), status5xx: BigInt(4) },
      { slot: "web-pr-4", day: new Date("2026-12-08T00:00:00Z"), requests: BigInt(10), bytesOut: 100, status4xx: BigInt(0), status5xx: BigInt(0) },
    ]);
    usageDays.mockResolvedValue([
      { slot: "web-prod", day: new Date("2026-11-20T00:00:00Z"), requests: 100, bytesOut: 1000, status4xx: 0, status5xx: 0 },
      // Inside the sample window: the daily total must be ignored so the day isn't counted twice.
      { slot: "web-prod", day: new Date("2026-12-07T00:00:00Z"), requests: 999, bytesOut: 1, status4xx: 0, status5xx: 0 },
    ]);
    const u = await appUsage("org", "app1", "30d", now);
    expect(u!.totals.requests).toBe(510);
    expect(u!.groups.map((g) => g.name)).toEqual(["Production", "Staging", "Previews"]);
    expect(u!.groups[0]).toMatchObject({ requests: 500, deploys: 1, buildSeconds: 120 });
    expect(u!.countedSince).toBeNull();
    expect(u!.previous).not.toBeNull();
  });
});
