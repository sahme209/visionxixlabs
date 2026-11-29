import { describe, expect, it } from "vitest";
import { AUTOMATED, chargebackCsv, monthRange, parseUsageMonth, summarizeEnterpriseAiUsage } from "../enterpriseAiUsage";

const now = new Date("2026-11-29T12:00:00Z");

describe("enterprise AI usage and chargeback", () => {
  it("totals spend per linked workspace against its budget and splits it by person", () => {
    const u = summarizeEnterpriseAiUsage({
      month: "2026-11", organizationIds: ["ws_a", "ws_b", "ws_c"],
      usage: [
        { organizationId: "ws_a", triggeredBy: "u1", billedCents: 900, inputTokens: 10, outputTokens: 5, calls: 3 },
        { organizationId: "ws_a", triggeredBy: "system:release_review", billedCents: 200, inputTokens: 1, outputTokens: 1, calls: 1 },
        { organizationId: "ws_a", triggeredBy: null, billedCents: 50, inputTokens: 1, outputTokens: 1, calls: 1 },
        { organizationId: "ws_b", triggeredBy: "u2", billedCents: 300, inputTokens: 4, outputTokens: 2, calls: 2 },
        { organizationId: "ws_other", triggeredBy: "u9", billedCents: 99999, inputTokens: 0, outputTokens: 0, calls: 1 },
      ],
      budgets: [{ organizationId: "ws_a", monthlyLimitCents: 1000, warningThresholdCents: 800 }, { organizationId: "ws_b", monthlyLimitCents: 1000, warningThresholdCents: 800 }],
      personLabel: (id) => ({ u1: "ann@acme.test", u2: "bo@acme.test" })[id],
    });
    expect(u.totalBilledCents).toBe(1450);
    expect(u.workspaces).toEqual([
      { organizationId: "ws_a", billedCents: 1150, budgetCents: 1000, percentOfBudget: 115, status: "at_limit" },
      { organizationId: "ws_b", billedCents: 300, budgetCents: 1000, percentOfBudget: 30, status: "ok" },
      { organizationId: "ws_c", billedCents: 0, budgetCents: null, percentOfBudget: null, status: "no_budget" },
    ]);
    expect(u.lines.find((l) => l.organizationId === "ws_a" && l.person === AUTOMATED)).toMatchObject({ billedCents: 250, calls: 2 });
    expect(u.lines.find((l) => l.person === "ann@acme.test")).toMatchObject({ organizationId: "ws_a", billedCents: 900 });
    expect(u.lines.some((l) => l.organizationId === "ws_other")).toBe(false);
  });
  it("flags the warning level", () => {
    const u = summarizeEnterpriseAiUsage({ month: "2026-11", organizationIds: ["ws_a"], usage: [{ organizationId: "ws_a", triggeredBy: "u1", billedCents: 850, inputTokens: 0, outputTokens: 0, calls: 1 }], budgets: [{ organizationId: "ws_a", monthlyLimitCents: 1000, warningThresholdCents: 800 }], personLabel: () => undefined });
    expect(u.workspaces[0]).toMatchObject({ status: "warning", percentOfBudget: 85 });
  });
  it("writes a formula-safe chargeback CSV in dollars", () => {
    const csv = chargebackCsv(summarizeEnterpriseAiUsage({ month: "2026-11", organizationIds: ["ws_a"], usage: [{ organizationId: "ws_a", triggeredBy: "u1", billedCents: 1234, inputTokens: 7, outputTokens: 3, calls: 2 }], budgets: [], personLabel: () => "=evil@acme.test" }));
    expect(csv.split("\n")[0]).toBe("month,workspace,person,billed_usd,calls,input_tokens,output_tokens");
    expect(csv).toContain("2026-11,ws_a,'=evil@acme.test,12.34,2,7,3");
  });
  it("accepts the current or a recent month only", () => {
    expect(parseUsageMonth(null, now)).toBe("2026-11");
    expect(parseUsageMonth("2026-10", now)).toBe("2026-10");
    expect(parseUsageMonth("2026-12", now)).toBeNull();
    expect(parseUsageMonth("2024-10", now)).toBeNull();
    expect(parseUsageMonth("2026-13", now)).toBeNull();
    expect(monthRange("2026-12")).toEqual({ start: new Date("2026-12-01T00:00:00Z"), end: new Date("2027-01-01T00:00:00Z") });
  });
});
