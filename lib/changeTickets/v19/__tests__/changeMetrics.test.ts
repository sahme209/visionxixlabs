import { describe, expect, it } from "vitest";
import { csvCell, metricsLine, ticketMetrics, ticketsCsv, type MetricTicket } from "../changeMetrics";

const now = new Date("2026-12-12T12:00:00Z");
const at = (h: number) => new Date(now.getTime() - h * 3_600_000);
const t = (over: Partial<MetricTicket>): MetricTicket => ({ number: 1, state: "closed", changeType: "normal", createdAt: at(48), closure: null, approvals: [], reviewOverdue: false, ...over });
const closed = (outcome: string, approvedAfterH = 1) => t({ closure: { outcome }, approvals: [{ userId: "u2", at: new Date(at(48).getTime() + approvedAfterH * 3_600_000).toISOString() }] });

describe("ticketMetrics", () => {
  it("counts outcomes and the success rate once three are deployed", () => {
    const m = ticketMetrics([closed("successful"), closed("successful_with_issues"), closed("failed"), closed("not_implemented"), t({ state: "rejected" }), t({ state: "awaiting_approval" })], now, 30);
    expect(m).toMatchObject({ raised: 6, successful: 1, withIssues: 1, failed: 1, notImplemented: 1, rejected: 1, open: 1 });
    expect(m.successRate).toBeCloseTo(2 / 3);
  });
  it("gives no rate or median below three", () => {
    const m = ticketMetrics([closed("successful"), closed("successful")], now, 30);
    expect(m.successRate).toBeNull();
    expect(m.medianApprovalMinutes).toBeNull();
  });
  it("leaves out tickets raised before the period and standard approvals from the wait", () => {
    const old = t({ createdAt: at(24 * 40), closure: { outcome: "failed" } });
    const std = t({ closure: { outcome: "successful" }, approvals: [{ userId: "standard:s1", at: at(47).toISOString() }] });
    const m = ticketMetrics([old, std, closed("successful", 1), closed("successful", 2), closed("successful", 3)], now, 30);
    expect(m.raised).toBe(4);
    expect(m.failed).toBe(0);
    expect(m.medianApprovalMinutes).toBe(120);
  });
});

describe("metricsLine", () => {
  it("is null with nothing raised and red when something failed", () => {
    expect(metricsLine(ticketMetrics([], now, 30))).toBeNull();
    const line = metricsLine(ticketMetrics([closed("successful"), closed("successful"), closed("failed"), t({ changeType: "emergency", state: "awaiting_approval" })], now, 30))!;
    expect(line.tone).toBe("red");
    expect(line.text).toContain("67% of 3 deployed went well");
    expect(line.text).toContain("1 emergency");
  });
});

describe("csv", () => {
  it("quotes cells and makes formulas inert", () => {
    expect(csvCell('a "b"')).toBe('"a ""b"""');
    expect(csvCell("=HYPERLINK(1)")).toBe(`"'=HYPERLINK(1)"`);
    expect(csvCell(null)).toBe('""');
  });
  it("writes a header and one line per ticket", () => {
    const csv = ticketsCsv([{ key: "V19-1", title: "+evil", environment: "Prod", changeType: "normal", risk: "low", riskReasons: ["a", "b"], requestedBy: "Dana", raisedAt: "x", windowStart: "s", windowEnd: "e", requiredApprovals: 1, approvals: [{ name: "Sam", at: "t" }], state: "closed", decidedBy: "Sam", decisionNote: null, outcome: "successful", closedAt: "c", deploymentId: "d1", incidentIds: [], emergencyReason: null, review: null, standardChange: null, repository: null, commit: null, rollbackPlan: "revert" }]);
    const lines = csv.trim().split("\r\n");
    expect(lines).toHaveLength(2);
    expect(lines[0]!.startsWith("key,title,environment")).toBe(true);
    expect(lines[1]).toContain(`"'+evil"`);
    expect(lines[1]).toContain('"a | b"');
  });
});
