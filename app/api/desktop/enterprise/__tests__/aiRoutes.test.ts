// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const m = vi.hoisted(() => ({ session: vi.fn(), admin: vi.fn(), links: vi.fn(), groupBy: vi.fn(), budgets: vi.fn(), users: vi.fn(), transaction: vi.fn(), save: vi.fn() }));
vi.mock("@/lib/desktop/resolveRequestDesktopSession", () => ({ resolveRequestDesktopSession: m.session }));
vi.mock("@/lib/db", () => ({ prisma: {
  enterpriseAdmin: { findUnique: m.admin },
  enterpriseWorkspace: { findMany: m.links },
  usageEvent: { groupBy: m.groupBy },
  workspaceAIUsageBudget: { findMany: m.budgets },
  user: { findMany: m.users },
  $transaction: m.transaction,
} }));
vi.mock("@/lib/billing/workspaceAIUsageBudgetSettings", () => ({ saveWorkspaceBudgetSettings: m.save }));
import * as Usage from "../[id]/ai-usage/route";
import * as Budget from "../[id]/workspaces/[organizationId]/ai-budget/route";

const req = (url: string, init: { method?: string; body?: string } = {}) => new NextRequest(`https://visionxixlabs.com${url}`, { ...init, headers: { authorization: "Bearer d", "content-type": "application/json" } });
const p = (id = "e1") => ({ params: Promise.resolve({ id }) });
beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("AXIOM_WORKSPACE_AI_USAGE_BUDGETS", "true");
  m.session.mockResolvedValue({ userId: "u1", organizationId: "ws_a", role: "owner" });
  m.admin.mockResolvedValue({ role: "admin" });
  m.links.mockResolvedValue([{ organizationId: "ws_a" }, { organizationId: "ws_b" }]);
  m.groupBy.mockResolvedValue([{ organizationId: "ws_b", triggeredBy: "u2", _sum: { billedCents: 500, inputTokens: 10, outputTokens: 4 }, _count: { _all: 2 } }]);
  m.budgets.mockResolvedValue([{ organizationId: "ws_b", monthlyLimitCents: 1000, warningThresholdCents: 800 }]);
  m.users.mockResolvedValue([{ id: "u2", email: "bo@acme.test" }]);
  m.transaction.mockImplementation(async (fn: (tx: unknown) => unknown) => fn({}));
});

describe("enterprise AI usage", () => {
  it("is for enterprise admins only", async () => {
    m.admin.mockResolvedValueOnce(null);
    expect((await Usage.GET(req("/api/desktop/enterprise/e1/ai-usage"), p())).status).toBe(403);
    expect(m.groupBy).not.toHaveBeenCalled();
  });
  it("returns spend per workspace and the chargeback, scoped to linked workspaces and the month", async () => {
    const res = await Usage.GET(req("/api/desktop/enterprise/e1/ai-usage?month=2026-11"), p());
    const body = await res.json();
    expect(body.data.totalBilledCents).toBe(500);
    expect(body.data.workspaces[0]).toMatchObject({ organizationId: "ws_b", percentOfBudget: 50, status: "ok" });
    expect(body.data.lines[0]).toMatchObject({ person: "bo@acme.test", billedCents: 500 });
    expect(m.groupBy).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ organizationId: { in: ["ws_a", "ws_b"] }, createdAt: { gte: new Date("2026-11-01T00:00:00Z"), lt: new Date("2026-12-01T00:00:00Z") } }) }));
  });
  it("downloads CSV and rejects bad months", async () => {
    const csv = await Usage.GET(req("/api/desktop/enterprise/e1/ai-usage?month=2026-11&format=csv"), p());
    expect(csv.headers.get("content-type")).toContain("text/csv");
    expect(await csv.text()).toContain("2026-11,ws_b,bo@acme.test,5.00,2,10,4");
    expect((await Usage.GET(req("/api/desktop/enterprise/e1/ai-usage?month=1999-01"), p())).status).toBe(400);
  });
});

describe("enterprise sets a workspace AI budget", () => {
  const put = (body: unknown) => Budget.PUT(req("/api/desktop/enterprise/e1/workspaces/ws_b/ai-budget", { method: "PUT", body: JSON.stringify(body) }), { params: Promise.resolve({ id: "e1", organizationId: "ws_b" }) });
  it("saves through the shared budget path with enterprise authority, for the target workspace", async () => {
    m.save.mockResolvedValue({ kind: "ok", data: { organizationId: "ws_b", revision: "2026-11-29T00:00:00.000Z", budget: null } });
    const res = await put({ expectedRevision: null, budget: { monthlyLimitCents: 50000, warningThresholdCents: 40000 } });
    expect(res.status).toBe(200);
    expect(m.save).toHaveBeenCalledWith({}, { organizationId: "ws_b", userId: "u1" }, expect.objectContaining({ viaEnterpriseId: "e1", budget: { monthlyLimitCents: 50000, warningThresholdCents: 40000 } }));
  });
  it("refuses non-admins, stale revisions, bad input and disabled budgets", async () => {
    m.save.mockResolvedValueOnce({ kind: "forbidden" });
    expect((await put({ expectedRevision: null, budget: null })).status).toBe(403);
    m.save.mockResolvedValueOnce({ kind: "conflict" });
    expect((await put({ expectedRevision: null, budget: null })).status).toBe(409);
    expect((await put({ expectedRevision: null, budget: { monthlyLimitCents: 100, warningThresholdCents: 200 } })).status).toBe(400);
    vi.stubEnv("AXIOM_WORKSPACE_AI_USAGE_BUDGETS", "false");
    expect((await put({ expectedRevision: null, budget: null })).status).toBe(503);
  });
});
