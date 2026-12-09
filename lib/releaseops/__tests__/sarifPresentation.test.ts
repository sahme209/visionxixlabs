import { describe, expect, it } from "vitest";
import { allowLine, dayAfter, findingBlocks, findingWhere, orderFindings, sarifHeadline, type SarifFindingView } from "../sarifPresentation";

const f = (over: Partial<SarifFindingView>): SarifFindingView => ({ tool: "Trivy", ruleId: "CVE-1", severity: "high", path: "src/a.ts", line: 3, fingerprint: "0123456789abcdef", new: null, allowed: false, ...over });
const limits = { maxCritical: 0, maxHigh: 2 };

describe("sarif presentation", () => {
  it("a finding counts only when critical or high, not allowed and not seen before", () => {
    expect(findingBlocks(f({}))).toBe(true);
    expect(findingBlocks(f({ severity: "medium" }))).toBe(false);
    expect(findingBlocks(f({ allowed: true }))).toBe(false);
    expect(findingBlocks(f({ new: false }))).toBe(false);
    expect(findingBlocks(f({ new: true, severity: "critical" }))).toBe(true);
  });
  it("puts the deciding findings first, then by severity, then allowed and seen before", () => {
    const order = orderFindings([f({ fingerprint: "a", allowed: true, severity: "critical" }), f({ fingerprint: "b", severity: "low" }), f({ fingerprint: "c", severity: "high" }), f({ fingerprint: "d", severity: "critical" }), f({ fingerprint: "e", new: false, severity: "critical" })]).map((x) => x.fingerprint);
    expect(order).toEqual(["d", "c", "b", "a", "e"]);
  });
  it("says what blocks and what lets it through", () => {
    expect(sarifHeadline({ status: "failed", statusReason: "over_findings_limit", counted: { critical: 1, high: 3 }, limits })).toBe("Blocks the release: 1 critical finding (limit 0) and 3 high findings (limit 2). Fix them, or allow one you've judged acceptable with a reason and a last day.");
    expect(sarifHeadline({ status: "failed", statusReason: "over_findings_limit", counted: { critical: 2, high: 0 }, limits, newOnly: true })).toContain("2 new critical findings (limit 0)");
    expect(sarifHeadline({ status: "error", statusReason: "sarif_truncated", counted: null, limits })).toMatch(/can't pass/);
    expect(sarifHeadline({ status: "passed", counted: { critical: 0, high: 0 }, limits })).toBe("No critical or high findings. Nothing blocks the release.");
    expect(sarifHeadline({ status: "passed", counted: { critical: 0, high: 1 }, limits })).toBe("Within the limits: 0 critical and 1 high counted.");
    expect(sarifHeadline({ status: "error", counted: null, limits })).toMatch(/doesn't count as passing/);
    expect(sarifHeadline({ status: "failed", counted: null, limits })).toMatch(/blocks the release/);
  });
  it("never says the release has no vulnerabilities", () => {
    for (const status of ["passed", "failed", "error"]) expect(sarifHeadline({ status, counted: { critical: 0, high: 0 }, limits }).toLowerCase()).not.toContain("no vulnerabilities");
  });
  it("builds an allow line that matches the allowed format once a reason is added", () => {
    expect(dayAfter(new Date("2026-12-09T23:30:00Z"), 30)).toBe("2027-01-08");
    expect(allowLine("0123456789abcdef", new Date("2026-12-09T10:00:00Z"))).toBe("0123456789abcdef 2027-01-08 ");
  });
  it("says where a finding is", () => {
    expect(findingWhere(f({}))).toBe("src/a.ts:3");
    expect(findingWhere(f({ line: null }))).toBe("src/a.ts");
    expect(findingWhere(f({ path: null }))).toBe("no file named");
  });
});
