import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ groupBy: vi.fn(), aggregate: vi.fn(), count: vi.fn(), budget: vi.fn(), alerts: vi.fn(), create: vi.fn(), webhook: vi.fn(), audit: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => ({ prisma: {
  usageEvent: { groupBy: m.groupBy, aggregate: m.aggregate, count: m.count },
  workspaceAIUsageBudget: { findUnique: m.budget },
  billingAlert: { findMany: m.alerts, create: m.create },
} }));
vi.mock("@/lib/billing/tenantBillingStore", () => ({ readBillingPlan: async () => ({ tier: "starter" }) }));
vi.mock("@/lib/audit/secureAudit", () => ({ record: m.audit }));
vi.mock("@/lib/webhooks/dispatchWebhookEvent", () => ({ dispatchWebhookEvent: m.webhook }));
import { scanBillingAlerts } from "../scanBillingAlerts";

beforeEach(() => {
  vi.clearAllMocks();
  m.groupBy.mockResolvedValue([{ organizationId: "ws_a", _count: { _all: 3 } }]);
  m.aggregate.mockResolvedValue({ _sum: { costCents: 0, billedCents: 950 } });
  m.count.mockResolvedValue(0);
  m.alerts.mockResolvedValue([]);
  m.create.mockResolvedValue({});
});

describe("workspace AI budget alerts", () => {
  it("fires 70% and 90% alerts against the workspace's own budget, with a webhook", async () => {
    m.budget.mockResolvedValue({ monthlyLimitCents: 1000 });
    await scanBillingAlerts(new Date("2026-11-29T12:00:00Z"));
    const fired = m.create.mock.calls.map((c) => c[0].data).filter((d) => d.dimension === "workspace_ai_budget");
    expect(fired.map((d) => d.threshold).sort()).toEqual([70, 90]);
    expect(fired[0]).toMatchObject({ limitAtTrigger: 1000, currentAtTrigger: 950, periodMonth: "2026-11" });
    expect(m.webhook).toHaveBeenCalledWith(expect.objectContaining({ eventKind: "billing.threshold_crossed", data: expect.objectContaining({ dimension: "workspace_ai_budget" }) }));
  });
  it("does nothing for a workspace without a budget", async () => {
    m.budget.mockResolvedValue(null);
    await scanBillingAlerts(new Date("2026-11-29T12:00:00Z"));
    expect(m.create.mock.calls.some((c) => c[0].data.dimension === "workspace_ai_budget")).toBe(false);
  });
});
