import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
const audit = vi.hoisted(() => vi.fn());
vi.mock("@/lib/audit/requiredAudit", () => ({ recordRequiredAudit: audit }));
import { saveWorkspaceBudgetSettings } from "../workspaceAIUsageBudgetSettings";

function tx(enterpriseRows: Array<{ role: string }>, memberRows: Array<{ role: string }> = []) {
  const queries: string[] = [];
  return {
    queries,
    $queryRawUnsafe: vi.fn(async (sql: string) => {
      queries.push(sql);
      if (sql.includes('"EnterpriseAdmin"')) return enterpriseRows;
      if (sql.includes('"OrgMembership"')) return memberRows;
      if (sql.includes("clock_timestamp")) return [{ now: new Date("2026-11-29T00:00:00Z") }];
      return [];
    }),
    $executeRawUnsafe: vi.fn(async () => 1),
    secureAuditRecord: {},
  };
}
const input = (viaEnterpriseId?: string) => ({ correlationId: "c1" as never, expectedRevision: null, budget: { monthlyLimitCents: 5000, warningThresholdCents: 4000 }, ...(viaEnterpriseId ? { viaEnterpriseId } : {}) });

describe("enterprise authority for workspace AI budgets", () => {
  it("lets an enterprise admin set a linked workspace's budget and records it on that workspace", async () => {
    const t = tx([{ role: "admin" }]);
    const r = await saveWorkspaceBudgetSettings(t as never, { organizationId: "ws_b", userId: "u1" }, input("e1"));
    expect(r.kind).toBe("ok");
    expect(t.queries.some((q) => q.includes('"OrgMembership"'))).toBe(false);
    expect(t.$executeRawUnsafe).toHaveBeenCalledWith(expect.stringContaining('INSERT INTO "WorkspaceAIUsageBudget"'), "ws_b", 5000, 4000);
    expect(audit).toHaveBeenCalledWith(expect.objectContaining({ action: "billing.workspace_ai_budget_changed", detail: expect.objectContaining({ viaEnterpriseId: "e1" }) }), t);
  });
  it("refuses someone who is not an admin of that enterprise or whose workspace is not linked", async () => {
    const t = tx([]);
    expect((await saveWorkspaceBudgetSettings(t as never, { organizationId: "ws_b", userId: "u1" }, input("e1"))).kind).toBe("forbidden");
    expect(t.$executeRawUnsafe).not.toHaveBeenCalled();
  });
  it("keeps the workspace owner path unchanged", async () => {
    const t = tx([], [{ role: "owner" }]);
    expect((await saveWorkspaceBudgetSettings(t as never, { organizationId: "ws_b", userId: "u1" }, input())).kind).toBe("ok");
    expect(t.queries.some((q) => q.includes('"EnterpriseAdmin"'))).toBe(false);
  });
});
