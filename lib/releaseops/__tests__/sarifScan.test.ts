import { describe, expect, it } from "vitest";
import {
  SARIF_MAX_RESULTS,
  allowanceActive,
  evaluateSarifScan,
  findingFingerprint,
  parseAllowed,
  parseSarif,
  sarifSummary,
  severityFromScore,
  type SarifFinding,
} from "../sarifScan";

const NOW = new Date("2026-12-09T12:00:00Z");

function log(results: unknown[], rules: unknown[] = [], tool = "Semgrep") {
  return { version: "2.1.0", runs: [{ tool: { driver: { name: tool, rules } }, results }] };
}
function result(ruleId: string, extra: Record<string, unknown> = {}) {
  return {
    ruleId,
    message: { text: `problem in ${ruleId}` },
    locations: [{ physicalLocation: { artifactLocation: { uri: "src/a.ts" }, region: { startLine: 12 } } }],
    ...extra,
  };
}
function parsedOk(input: unknown) {
  const p = parseSarif(input);
  if (!p.ok) throw new Error(p.detail);
  return p;
}

describe("parseSarif", () => {
  it("refuses anything that isn't SARIF 2.1.0", () => {
    expect(parseSarif(null)).toMatchObject({ ok: false });
    expect(parseSarif({ version: "2.0.0", runs: [{}] })).toMatchObject({ ok: false, detail: "version must be 2.1.0" });
    expect(parseSarif({ version: "2.1.0", runs: [] })).toMatchObject({ ok: false, detail: "no runs" });
    expect(parseSarif({ version: "2.1.0", runs: [{ tool: { driver: {} } }] })).toMatchObject({ ok: false, detail: "a run has no tool.driver.name" });
    expect(parseSarif({ version: "2.1.0", runs: [{ tool: { driver: { name: "x" } }, results: {} }] })).toMatchObject({ ok: false, detail: "results is not a list" });
  });

  it("reads severity from security-severity first, then the level, then the rule default", () => {
    const p = parsedOk(log(
      [
        result("r1", { properties: { "security-severity": "9.8" } }),
        result("r2", { level: "error" }),
        result("r3"),
        { ruleIndex: 1, message: { text: "by index" } },
      ],
      [{ id: "r3", defaultConfiguration: { level: "note" } }, { id: "r4", properties: { "security-severity": "7.5" } }],
    ));
    expect(p.findings.map((f) => [f.ruleId, f.severity])).toEqual([["r1", "critical"], ["r2", "high"], ["r3", "low"], ["r4", "high"]]);
    expect(p.findings[0]).toMatchObject({ tool: "Semgrep", path: "src/a.ts", line: 12 });
  });

  it("skips results that aren't failures and accepted suppressions", () => {
    const p = parsedOk(log([
      result("pass", { kind: "pass" }),
      result("suppressed", { suppressions: [{ kind: "inSource" }] }),
      result("rejected", { suppressions: [{ kind: "external", status: "rejected" }] }),
      result("kept", { kind: "fail" }),
    ]));
    expect(p.findings.map((f) => f.ruleId)).toEqual(["rejected", "kept"]);
  });

  it("marks a report over the result cap as truncated", () => {
    const many = Array.from({ length: SARIF_MAX_RESULTS + 1 }, (_, i) => result(`r${i}`));
    const p = parsedOk(log(many));
    expect(p.findings).toHaveLength(SARIF_MAX_RESULTS);
    expect(p.truncated).toBe(true);
  });
});

describe("findingFingerprint", () => {
  it("is stable when the line or a number in the message moves, and uses the tool's own fingerprint when given", () => {
    const a = parsedOk(log([result("r1", { message: { text: "found 3 issues" } })])).findings[0]!;
    const b = parsedOk(log([result("r1", { message: { text: "found 4 issues" }, locations: [{ physicalLocation: { artifactLocation: { uri: "src/a.ts" }, region: { startLine: 99 } } }] })])).findings[0]!;
    expect(a.fingerprint).toBe(b.fingerprint);
    expect(a.fingerprint).toMatch(/^[0-9a-f]{16}$/);
    expect(findingFingerprint("t", "r", "a", "h=1", "m")).toBe(findingFingerprint("t", "r", "other", "h=1", "different"));
    expect(findingFingerprint("t", "r", "a", null, "m")).not.toBe(findingFingerprint("t", "r", "b", null, "m"));
  });
});

describe("severityFromScore", () => {
  it("follows the CVSS bands", () => {
    expect([9, 8.9, 7, 6.9, 4, 3.9, 0.1, 0].map(severityFromScore)).toEqual(["critical", "high", "high", "medium", "medium", "low", "low", "note"]);
  });
});

describe("allowed findings", () => {
  it("parses only well-formed lines and expires after the end of the UTC day", () => {
    const allowed = parseAllowed(["0123456789abcdef 2026-12-09 false positive in tests", "nope", "0123456789abcdef 2026-12-09 short"]);
    expect(allowed).toHaveLength(1);
    expect(allowanceActive(allowed[0]!, new Date("2026-12-09T23:59:59Z"))).toBe(true);
    expect(allowanceActive(allowed[0]!, new Date("2026-12-10T00:00:00Z"))).toBe(false);
  });
});

function finding(severity: SarifFinding["severity"], fingerprint: string): SarifFinding {
  return { tool: "T", ruleId: `r-${fingerprint}`, severity, path: "a", line: 1, fingerprint, message: "m" };
}
const base = { reportedStatus: "passed" as const, maxCritical: 0, maxHigh: 0, newOnly: false, baselineFingerprints: null, allowed: [], now: NOW };

describe("evaluateSarifScan", () => {
  it("fails over the limits and passes under them", () => {
    const over = evaluateSarifScan({ ...base, parsed: { findings: [finding("high", "a".repeat(16))], truncated: false } });
    expect(over).toMatchObject({ status: "failed", reason: "over_findings_limit" });
    const under = evaluateSarifScan({ ...base, maxHigh: 1, parsed: { findings: [finding("high", "a".repeat(16)), finding("medium", "b".repeat(16))], truncated: false } });
    expect(under).toMatchObject({ status: "passed", reason: null });
    expect(under.total).toMatchObject({ high: 1, medium: 1 });
  });

  it("keeps the scanner's own failure", () => {
    expect(evaluateSarifScan({ ...base, reportedStatus: "failed", parsed: { findings: [], truncated: false } }).status).toBe("failed");
  });

  it("counts only new findings with newOnly, and says when there was nothing to compare with", () => {
    const fs = [finding("critical", "a".repeat(16)), finding("high", "b".repeat(16))];
    const known = evaluateSarifScan({ ...base, maxHigh: 1, newOnly: true, baselineFingerprints: ["a".repeat(16)], parsed: { findings: fs, truncated: false } });
    expect(known).toMatchObject({ status: "passed", noBaseline: false });
    expect(known.counted).toMatchObject({ critical: 0, high: 1 });
    expect(known.findings.find((f) => f.fingerprint === "a".repeat(16))?.new).toBe(false);
    const none = evaluateSarifScan({ ...base, newOnly: true, parsed: { findings: fs, truncated: false } });
    expect(none).toMatchObject({ status: "failed", noBaseline: true });
  });

  it("leaves out allowed findings until the allowance expires, and reports expired ones", () => {
    const fp = "c".repeat(16);
    const parsed = { findings: [finding("critical", fp)], truncated: false };
    const active = evaluateSarifScan({ ...base, parsed, allowed: parseAllowed([`${fp} 2026-12-31 accepted risk until the vendor patch`]) });
    expect(active).toMatchObject({ status: "passed", allowed: 1, expiredAllowances: 0 });
    // Not part of the baseline, so once the allowance ends newOnly can't treat it as already known.
    expect(active.fingerprints).toEqual([]);
    const expired = evaluateSarifScan({ ...base, parsed, allowed: parseAllowed([`${fp} 2026-12-01 accepted risk until the vendor patch`]) });
    expect(expired).toMatchObject({ status: "failed", allowed: 0, expiredAllowances: 1 });
  });

  it("fails closed on a truncated report that is under the limits", () => {
    const e = evaluateSarifScan({ ...base, parsed: { findings: [], truncated: true } });
    expect(e).toMatchObject({ status: "error", reason: "sarif_truncated" });
    expect(sarifSummary(e, { maxCritical: 0, maxHigh: 0 })).toContain("can't pass");
  });

  it("lists deciding findings first and de-duplicates rows", () => {
    const e = evaluateSarifScan({ ...base, maxCritical: 5, maxHigh: 5, parsed: { findings: [finding("low", "l".repeat(16)), finding("high", "h".repeat(16)), finding("high", "h".repeat(16))], truncated: false } });
    expect(e.findings.map((f) => f.severity)).toEqual(["high", "low"]);
    expect(e.total.high).toBe(2);
    expect(e.fingerprints).toHaveLength(2);
  });

  it("summarises in one line", () => {
    const e = evaluateSarifScan({ ...base, maxHigh: 2, parsed: { findings: [finding("high", "a".repeat(16))], truncated: false } });
    expect(sarifSummary(e, { maxCritical: 0, maxHigh: 2 })).toBe("1 finding: 0 critical, 1 high, 0 medium, 0 low. Counted findings: 0 critical, 1 high (limits 0 and 2).");
  });
});
