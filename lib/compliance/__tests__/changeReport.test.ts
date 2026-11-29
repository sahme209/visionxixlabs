import { describe, expect, it } from "vitest";
import { buildChangeReport, changeReportCsv, parseRange, type ChangeExecution } from "../changeReport";

const C = "a".repeat(40);
const exec = (over: Partial<ChangeExecution> = {}): ChangeExecution => ({ id: "d1", repository: "acme/api", environment: "Production", environmentId: "env-prod", tier: "prod", sourceRef: "main", commit: C, triggeredBy: "ana@acme.test", source: "desktop", status: "completed", conclusion: "success", rollbackStatus: "not_started", branchPolicyId: "pol1", pullRequestUrl: "https://github.com/acme/api/pull/1", createdAt: new Date("2026-11-20T10:00:00Z"), completedAt: new Date("2026-11-20T10:05:00Z"), ...over });
const base = { organizationId: "org1", from: new Date("2026-11-01T00:00:00Z"), to: new Date("2026-11-30T23:59:59Z"), generatedAt: new Date("2026-11-29T00:00:00Z"), truncated: false, bypasses: [], checkResults: [], blockingChecks: [] as string[] };

describe("change-management report", () => {
  it("a reviewed, policy-gated production deploy has no exceptions", () => {
    const r = buildChangeReport({ ...base, executions: [exec()] });
    expect(r.rows[0]).toMatchObject({ production: true, branchPolicy: "enforced", checks: "none_required", emergencyBypass: false, exceptions: [] });
    expect(r.totals).toMatchObject({ deployments: 1, production: 1, withExceptions: 0 });
    expect(r.digest).toMatch(/^[0-9a-f]{64}$/);
  });
  it("flags production deploys without review evidence or branch policy, and failed deploys", () => {
    const r = buildChangeReport({ ...base, executions: [exec({ pullRequestUrl: null, branchPolicyId: null, conclusion: "failure" })] });
    expect(r.rows[0].exceptions).toEqual(["no_review_evidence", "no_branch_policy", "deployment_failed"]);
  });
  it("does not flag review evidence for non-production environments", () => {
    expect(buildChangeReport({ ...base, executions: [exec({ tier: "stage", pullRequestUrl: null, branchPolicyId: null })] }).rows[0].exceptions).toEqual([]);
  });
  it("links an emergency bypass recorded just before the deploy of the same commit", () => {
    const bypass = { environmentId: "env-prod", createdAt: new Date("2026-11-20T09:58:00Z"), summary: `Authorized emergency production bypass for acme/api@main (${C}). Reason: outage`, actor: "lead@acme.test" };
    const r = buildChangeReport({ ...base, bypasses: [bypass], executions: [exec({ branchPolicyId: null })] });
    expect(r.rows[0]).toMatchObject({ emergencyBypass: true, bypassApprovedBy: "lead@acme.test", exceptions: ["emergency_bypass"] });
    const later = buildChangeReport({ ...base, bypasses: [{ ...bypass, createdAt: new Date("2026-11-20T09:00:00Z") }], executions: [exec()] });
    expect(later.rows[0].emergencyBypass).toBe(false);
  });
  it("uses the latest result of each blocking check and flags missing ones", () => {
    const results = [
      { commit: C, checkKey: "trivy", status: "failed", reportedAt: new Date("2026-11-20T09:00:00Z") },
      { commit: C, checkKey: "trivy", status: "passed", reportedAt: new Date("2026-11-20T09:30:00Z") },
    ];
    expect(buildChangeReport({ ...base, checkResults: results, blockingChecks: ["trivy"], executions: [exec()] }).rows[0].checks).toBe("passed");
    expect(buildChangeReport({ ...base, checkResults: results, blockingChecks: ["trivy", "zap"], executions: [exec()] }).rows[0].exceptions).toEqual(["blocking_check_missing"]);
    expect(buildChangeReport({ ...base, checkResults: [results[0]], blockingChecks: ["trivy"], executions: [exec()] }).rows[0].exceptions).toEqual(["blocking_check_failed"]);
  });
  it("writes CSV with the digest and neutralizes formulas", () => {
    const csv = changeReportCsv(buildChangeReport({ ...base, executions: [exec({ triggeredBy: "=HYPERLINK(1)" })] }));
    expect(csv.split("\n")[0]).toContain("id,date,repository,environment,production");
    expect(csv).toContain("'=HYPERLINK(1)");
    expect(csv).toMatch(/# sha256 of rows: [0-9a-f]{64}/);
  });
  it("accepts an inclusive date range up to 366 days", () => {
    const now = new Date("2026-11-29T12:00:00Z");
    expect(parseRange("2026-11-01", "2026-11-29", now)).toEqual({ from: new Date("2026-11-01T00:00:00.000Z"), to: new Date("2026-11-29T23:59:59.999Z") });
    expect(parseRange(null, null, now)?.to).toEqual(now);
    expect(parseRange("2025-01-01", "2026-11-29", now)).toBeNull();
    expect(parseRange("2026-11-29", "2026-11-01", now)).toBeNull();
    expect(parseRange("11/01/2026", null, now)).toBeNull();
  });
});
