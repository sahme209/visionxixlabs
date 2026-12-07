import { describe, expect, it } from "vitest";
import { buildChangeReport } from "../changeReport";
import { buildRegulatorPack, regulatorPackCsv, isRegulatorFramework } from "../regulatorPack";

const at = (d: string) => new Date(`2026-11-${d}T10:00:00Z`);
const base = { repository: "acme/api", environment: "Production", environmentId: "env_p", tier: "prod", sourceRef: "main", triggeredBy: "dev@acme.test", source: "desktop", status: "completed", rollbackStatus: "not_started", completedAt: null };
const report = buildChangeReport({
  organizationId: "o", from: at("01"), to: at("30"), generatedAt: at("30"), truncated: false, blockingChecks: ["tests"],
  executions: [
    { ...base, id: "d_good", commit: "a".repeat(40), conclusion: "success", branchPolicyId: "bp", pullRequestUrl: "https://github.com/acme/api/pull/1", createdAt: at("02") },
    { ...base, id: "d_nopr", commit: "b".repeat(40), conclusion: "success", branchPolicyId: "bp", pullRequestUrl: null, createdAt: at("03") },
    { ...base, id: "d_fail", commit: "c".repeat(40), conclusion: "failure", branchPolicyId: null, pullRequestUrl: null, createdAt: at("04"), rollbackStatus: "succeeded" },
  ],
  bypasses: [],
  checkResults: [{ commit: "a".repeat(40), checkKey: "tests", status: "passed", reportedAt: at("02") }, { commit: "b".repeat(40), checkKey: "tests", status: "passed", reportedAt: at("03") }],
});

const pack = (framework: "dora" | "sox") => buildRegulatorPack({
  framework, report, generatedAt: at("30"), approvedExecutionIds: new Set(["d_fail"]),
  governedChanges: [
    { id: "c_flag", date: at("05").toISOString(), environment: "Production", production: true, kind: "feature_flag", target: "flags/checkout", risk: "medium", status: "applied", emergency: false, approved: false, changeTicket: null, hasRollbackPlan: true, requestedBy: "ops@acme.test" },
    { id: "c_iam", date: at("06").toISOString(), environment: "Production", production: true, kind: "iam", target: "role/deployer", risk: "critical", status: "applied", emergency: true, approved: false, changeTicket: null, hasRollbackPlan: false, requestedBy: "ops@acme.test" },
    { id: "c_dev", date: at("06").toISOString(), environment: "Dev", production: false, kind: "config", target: "x", risk: "low", status: "applied", emergency: false, approved: false, changeTicket: null, hasRollbackPlan: false, requestedBy: "ops@acme.test" },
  ],
  observedChanges: [
    { id: "o_1", date: at("07").toISOString(), environment: "Production", actor: "arn:aws:iam::1:user/bob", action: "PutBucketPolicy", resource: "bucket", explained: false, acknowledgedBy: null },
    { id: "o_2", date: at("08").toISOString(), environment: "Production", actor: "deployer", action: "UpdateService", resource: "svc", explained: true, acknowledgedBy: null },
  ],
});

describe("regulator evidence pack", () => {
  it("measures each control and names the exception rows", () => {
    const p = pack("dora");
    const c = Object.fromEntries(p.controls.map((x) => [x.key, x]));
    expect(p.population).toMatchObject({ productionDeployments: 3, productionGovernedChanges: 2, unexplainedChanges: 1 });
    expect(c.recorded).toMatchObject({ covered: 5, population: 6, exceptions: ["observed:o_1"], reference: "Art. 17(1)(d)" });
    expect(c.authorized!.exceptions).toEqual(["change:c_iam"]);
    expect(c.tested!.exceptions).toEqual(["deployment:d_fail"]);
    // Round 21: production governed changes need a second person's approval too.
    expect(c.reviewed!.exceptions).toEqual(["change:c_flag", "deployment:d_nopr"]);
    expect(c.emergency).toMatchObject({ population: 1, exceptions: ["change:c_iam"] });
    expect(c.rollback!.exceptions).toEqual(["change:c_iam"]);
    expect(c.unauthorized).toMatchObject({ covered: 0, population: 1, exceptions: ["observed:o_1"] });
    expect(p.disclaimer).toMatch(/not certified/);
  });

  it("is deterministic and framework-specific", () => {
    expect(pack("dora").digest).toBe(pack("dora").digest);
    expect(pack("sox").digest).not.toBe(pack("dora").digest);
    expect(pack("sox").controls[0]!.reference).toBe("PC-1");
  });

  it("exports controls as CSV with the digest", () => {
    const csv = regulatorPackCsv(pack("dora"));
    expect(csv).toContain("key,reference,requirement,covered,population,percent,exceptions,evidence");
    expect(csv).toContain(`# sha256: ${pack("dora").digest}`);
    expect(isRegulatorFramework("pci")).toBe(true);
    expect(isRegulatorFramework("hipaa")).toBe(true);
    expect(isRegulatorFramework("hitrust")).toBe(true);
    expect(isRegulatorFramework("nist80053")).toBe(true);
    expect(isRegulatorFramework("fedramp")).toBe(false);
  });

  it("round 21: includes AI-agent actions on production; HIPAA references", () => {
    const p = buildRegulatorPack({
      framework: "hipaa", report, generatedAt: at("30"), approvedExecutionIds: new Set(["d_fail"]), governedChanges: [], observedChanges: [],
      agentRequests: [
        { id: "a_ok", date: at("09").toISOString(), agentName: "claude-code", actionKind: "flag_change", target: "flag:x", status: "completed", policyDecision: "require_approval", decidedBy: "sec@corvane.test", outcome: "succeeded" },
        { id: "a_auto", date: at("10").toISOString(), agentName: "copilot", actionKind: "read", target: "logs", status: "completed", policyDecision: "allow", decidedBy: null, outcome: "succeeded" },
        { id: "a_pending", date: at("11").toISOString(), agentName: "copilot", actionKind: "deploy", target: "api", status: "pending", policyDecision: "require_approval", decidedBy: null, outcome: null },
      ],
    });
    const c = Object.fromEntries(p.controls.map((x) => [x.key, x]));
    expect(p.agentRequests).toHaveLength(3);
    expect(c.recorded).toMatchObject({ reference: "164.312(b)", covered: 5 });
    expect(c.reviewed!.exceptions).toContain("agent:a_auto");
    expect(c.reviewed!.exceptions).not.toContain("agent:a_ok");
    expect(c.authorized!.exceptions).not.toContain("agent:a_auto");
  });

  it("counts releases let through during a V19 outage as emergency changes until someone reviews them", () => {
    const p = buildRegulatorPack({
      framework: "dora", report, generatedAt: at("30"), approvedExecutionIds: new Set(["d_fail"]), governedChanges: [], observedChanges: [],
      agentRequests: [
        { id: "e_open", date: at("12").toISOString(), agentName: "deploy-api", actionKind: "deploy", target: "acme/api@abc", status: "emergency_unreviewed", policyDecision: "outage_fallback", decidedBy: null, outcome: null },
        { id: "e_done", date: at("13").toISOString(), agentName: "deploy-api", actionKind: "deploy", target: "acme/api@def", status: "emergency_reviewed", policyDecision: "outage_fallback", decidedBy: "cto@corvane.test", outcome: "succeeded" },
      ],
    });
    const c = Object.fromEntries(p.controls.map((x) => [x.key, x]));
    expect(c.emergency!.exceptions).toEqual(["agent:e_open"]);
    expect(c.emergency!.population).toBeGreaterThanOrEqual(2);
    expect(c.authorized!.exceptions).toContain("agent:e_open");
    expect(c.authorized!.exceptions).not.toContain("agent:e_done");
    expect(c.reviewed!.exceptions).toContain("agent:e_open");
  });
});
