import { beforeEach, describe, expect, it, vi } from "vitest";

const told: Array<{ summary: string }> = [];
const sent: Array<{ appId: string; summary: string }> = [];
let totals = { requests: 0, bytesOut: 0 };
let alerts: unknown = { rules: { monthlyRequests: 1_000_000 } };
const alertWheres: unknown[] = [];

vi.mock("server-only", () => ({}));
vi.mock("@/lib/hosting/hostingAlertsStore", () => ({
  alertOnUsageLimit: async (_o: string, appId: string, summary: string) => { sent.push({ appId, summary }); told.push({ summary }); return true; },
}));
vi.mock("@/lib/hosting/hostingUsageStore", async () => {
  const { storedSettingsOf } = await import("../hostingAlerts");
  return {
    appMonthTotals: async () => totals,
    limitsOf: (raw: unknown) => { const r = storedSettingsOf(raw).rules; return { monthlyRequests: r.monthlyRequests, monthlyGb: r.monthlyGb }; },
  };
});
vi.mock("@/lib/db", () => ({
  prisma: {
    hostingTarget: { findMany: async ({ where }: { where: { organizationId: string } }) => (where.organizationId === "ws1" ? [{ appId: "app1" }, { appId: "app1" }] : []) },
    hostingApp: { findFirst: async () => ({ alerts }) },
    hostingAlert: { findMany: async ({ where }: { where: unknown }) => { alertWheres.push(where); return told; } },
  },
}));

import { checkUsageLimits } from "../hostingUsageLimitsStore";

const at = (iso: string) => new Date(iso);

describe("checkUsageLimits", () => {
  beforeEach(() => { told.length = 0; sent.length = 0; alertWheres.length = 0; alerts = { rules: { monthlyRequests: 1_000_000 } }; });

  it("tells each step once a month, once per app", async () => {
    totals = { requests: 520_000, bytesOut: 0 };
    await checkUsageLimits("ws1", "srv1", ["web-prod", "web-stg"], at("2026-12-11T10:15:00Z"));
    expect(sent).toHaveLength(1);
    expect(sent[0]!.summary).toMatch(/^Requests this month reached 50% of the limit: 520k of 1M\./);
    // Only this month's alerts count as told.
    expect(alertWheres[0]).toMatchObject({ organizationId: "ws1", appId: "app1", kind: "usage_limit", startedAt: { gte: new Date("2026-12-01T00:00:00Z") } });

    await checkUsageLimits("ws1", "srv1", ["web-prod"], at("2026-12-11T10:30:00Z"));
    expect(sent).toHaveLength(1);

    totals = { requests: 1_100_000, bytesOut: 0 };
    await checkUsageLimits("ws1", "srv1", ["web-prod"], at("2026-12-11T10:45:00Z"));
    expect(sent).toHaveLength(2);
    expect(sent[1]!.summary).toContain("passed 100% of the limit");
  });

  it("runs only every 15 minutes, only with a limit, only for the workspace's apps", async () => {
    totals = { requests: 900_000, bytesOut: 0 };
    await checkUsageLimits("ws1", "srv1", ["web-prod"], at("2026-12-11T10:16:00Z"));
    await checkUsageLimits("ws2", "srv1", ["web-prod"], at("2026-12-11T10:15:00Z"));
    alerts = { rules: {} };
    await checkUsageLimits("ws1", "srv1", ["web-prod"], at("2026-12-11T10:15:00Z"));
    expect(sent).toHaveLength(0);
  });
});
