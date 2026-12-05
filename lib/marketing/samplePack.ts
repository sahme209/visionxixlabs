/**
 * A sample regulator evidence pack for the public regulation pages. It runs the real pack builder
 * (lib/compliance/regulatorPack.ts) over a small, fixed, clearly fictional month of changes, so the
 * preview shows exactly what V19 produces, including exceptions. Nothing here is a customer's
 * data, and every surface that shows it labels it as a sample.
 */
import { buildChangeReport } from "@/lib/compliance/changeReport";
import { buildRegulatorPack, regulatorPackCsv, type RegulatorFramework, type RegulatorPack } from "@/lib/compliance/regulatorPack";

export const SAMPLE_ORGANIZATION = "Example Bank (sample data)";

const day = (d: number, h = 10) => new Date(Date.UTC(2026, 10, d, h, 0, 0));
const sha = (c: string) => c.repeat(40);
const base = { repository: "example-bank/payments-api", environment: "Production", environmentId: "env_prod", tier: "prod", sourceRef: "main", source: "desktop", status: "completed", rollbackStatus: "not_started", completedAt: null } as const;

const REPORT = buildChangeReport({
  organizationId: "ws_sandbox_sample_pack",
  from: day(1, 0), to: day(30, 23), generatedAt: day(30, 23), truncated: false, blockingChecks: ["unit-tests", "security-scan"],
  executions: [
    { ...base, id: "dep_1021", commit: sha("a"), triggeredBy: "maria@example.test", conclusion: "success", branchPolicyId: "bp_main", pullRequestUrl: "https://github.com/example-bank/payments-api/pull/412", createdAt: day(3), changeTicket: "CHG-2041", approvedBy: ["li@example.test"] },
    { ...base, id: "dep_1022", commit: sha("b"), triggeredBy: "li@example.test", conclusion: "success", branchPolicyId: "bp_main", pullRequestUrl: "https://github.com/example-bank/payments-api/pull/418", createdAt: day(7), changeTicket: "CHG-2057", approvedBy: ["maria@example.test"] },
    { ...base, id: "dep_1023", commit: sha("c"), triggeredBy: "sam@example.test", conclusion: "success", branchPolicyId: "bp_main", pullRequestUrl: null, createdAt: day(11) },
    { ...base, id: "dep_1024", commit: sha("d"), triggeredBy: "maria@example.test", conclusion: "failure", branchPolicyId: "bp_main", pullRequestUrl: "https://github.com/example-bank/payments-api/pull/431", createdAt: day(15), rollbackStatus: "succeeded", changeTicket: "CHG-2090", approvedBy: ["li@example.test"] },
    { ...base, id: "dep_1025", commit: sha("e"), triggeredBy: "li@example.test", conclusion: "success", branchPolicyId: "bp_main", pullRequestUrl: "https://github.com/example-bank/payments-api/pull/440", createdAt: day(21), changeTicket: "CHG-2113", approvedBy: ["sam@example.test"] },
    { ...base, id: "dep_1026", commit: sha("f"), environment: "Staging", environmentId: "env_staging", tier: "staging", triggeredBy: "sam@example.test", conclusion: "success", branchPolicyId: null, pullRequestUrl: null, createdAt: day(24) },
  ],
  bypasses: [],
  checkResults: [
    ...["a", "b", "d", "e"].flatMap((c) => ["unit-tests", "security-scan"].map((k) => ({ commit: sha(c), checkKey: k, status: "passed", reportedAt: day(2) }))),
    { commit: sha("c"), checkKey: "unit-tests", status: "passed", reportedAt: day(10) },
  ],
});

const GOVERNED = [
  { id: "chg_flag_88", date: day(9).toISOString(), environment: "Production", production: true, kind: "feature_flag", target: "flags/instant-transfers", risk: "medium", status: "applied", emergency: false, approved: true, changeTicket: "CHG-2066", hasRollbackPlan: true, requestedBy: "maria@example.test" },
  { id: "chg_iam_12", date: day(18).toISOString(), environment: "Production", production: true, kind: "iam", target: "role/payments-deployer", risk: "critical", status: "applied", emergency: true, approved: true, changeTicket: "INC-311", hasRollbackPlan: false, requestedBy: "sam@example.test" },
] as const;

const OBSERVED = [
  { id: "obs_cloudtrail_7", date: day(19).toISOString(), environment: "Production", actor: "arn:aws:iam::111122223333:user/ops-break-glass", action: "PutBucketPolicy", resource: "s3://example-bank-statements", explained: false, acknowledgedBy: "li@example.test" },
  { id: "obs_cloudtrail_9", date: day(26).toISOString(), environment: "Production", actor: "arn:aws:iam::111122223333:user/contractor-7", action: "ModifyDBInstance", resource: "rds:payments-db", explained: false, acknowledgedBy: null },
] as const;

const AGENTS = [
  { id: "agt_501", date: day(22).toISOString(), agentName: "Release assistant", actionKind: "deploy", target: "payments-api@production", status: "approved", policyDecision: "require_approval", decidedBy: "maria@example.test", outcome: "succeeded" },
] as const;

/** The sample pack for one framework. Same input every time, so the digest is stable. */
export function samplePack(framework: RegulatorFramework): RegulatorPack {
  return buildRegulatorPack({
    framework, report: REPORT, generatedAt: day(30, 23),
    approvedExecutionIds: new Set(["dep_1021", "dep_1022", "dep_1024", "dep_1025"]),
    governedChanges: GOVERNED, observedChanges: OBSERVED, agentRequests: AGENTS,
  });
}

export function samplePackCsv(framework: RegulatorFramework): string {
  return `# SAMPLE DATA for ${SAMPLE_ORGANIZATION}. Not a real organization or audit.\n${regulatorPackCsv(samplePack(framework))}`;
}

/** Plain words for an exception id such as "deployment:dep_1023". */
export function describeException(id: string): string {
  const [type, ref] = id.split(":");
  const label: Record<string, string> = { deployment: "Deployment", change: "Governed change", observed: "Change seen in cloud audit logs", agent: "AI agent action" };
  return `${label[type] ?? type} ${ref}`;
}
