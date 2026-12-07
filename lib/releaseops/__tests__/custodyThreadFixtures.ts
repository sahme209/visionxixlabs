/** A sample release for the Custody thread tests and previews: staging then production, two approvers. */
import { buildReleaseEvidencePack, type ReleaseEvidencePack, type ReleaseEvidencePackInput } from "@/lib/releaseops/releaseEvidencePack";

const COMMIT = "4f9c2e17a0b3d5c6e7f8091a2b3c4d5e6f708192";
const check = (checkKey: string, reportedAt: string, status = "passed") => ({ checkKey, checkVersion: 1, stage: "pre_deploy", status, environment: null, runUrl: null, reportedAt });

export const CT_INPUT: ReleaseEvidencePackInput = {
  organizationId: "org_northwind", repositoryFullName: "northwind/payments-api", commitSha: COMMIT, generatedAt: "2026-12-04T18:00:00Z",
  deployments: [
    { id: "dep_stg", environment: "Staging", environmentTier: "staging", sourceRef: "main", triggeredByUserId: "usr_maya", source: "desktop", status: "completed", conclusion: "success", rollbackStatus: "none", branchPolicyId: "bp_1", pullRequestUrl: "https://github.com/northwind/payments-api/pull/482", workflowUrl: null, configDigest: "sha256:aa", createdAt: "2026-12-04T14:20:00Z", completedAt: "2026-12-04T14:26:00Z" },
    { id: "dep_prod", environment: "Production", environmentTier: "prod", sourceRef: "main", triggeredByUserId: "usr_maya", source: "desktop", status: "completed", conclusion: "success", rollbackStatus: "none", branchPolicyId: "bp_1", pullRequestUrl: "https://github.com/northwind/payments-api/pull/482", workflowUrl: null, configDigest: "sha256:bb", createdAt: "2026-12-04T16:02:00Z", completedAt: "2026-12-04T16:11:00Z", changeTicket: "CHG-2291", artifactDigest: "sha256:9d1e" },
  ],
  checkResults: [check("unit-tests", "2026-12-04T14:05:00Z"), check("integration-tests", "2026-12-04T14:09:00Z"), check("lint", "2026-12-04T14:03:00Z"), check("sbom", "2026-12-04T14:11:00Z"), check("cosign-signature", "2026-12-04T14:12:00Z"), check("trivy-scan", "2026-12-04T14:13:00Z")],
  auditEvents: Array.from({ length: 14 }, (_, i) => ({ kind: "deployment.event", subjectId: `e${i}`, outcome: "ok", summary: "event", actorUserId: null, createdAt: `2026-12-04T15:${String(10 + i).padStart(2, "0")}:00Z` })),
  approvals: [
    { id: "apr_stg", environment: "Staging", requestedBy: "usr_maya", requestedByEmail: "maya.chen@northwind.example", reason: "Refund retries", requiredApprovals: 1, approvers: "any engineer", approvals: [{ userId: "usr_omar", at: "2026-12-04T14:18:00Z", email: "omar.haddad@northwind.example" }], status: "approved", decidedNote: null, createdAt: "2026-12-04T14:15:00Z", usedAt: "2026-12-04T14:20:00Z", usedByExecutionId: "dep_stg" },
    { id: "apr_prod", environment: "Production", requestedBy: "usr_maya", requestedByEmail: "maya.chen@northwind.example", reason: "Refund retries", requiredApprovals: 2, approvers: "release managers", approvals: [{ userId: "usr_omar", at: "2026-12-04T15:41:00Z", email: "omar.haddad@northwind.example" }, { userId: "usr_priya", at: "2026-12-04T15:58:00Z", email: "priya.nair@northwind.example" }], status: "approved", decidedNote: null, createdAt: "2026-12-04T15:30:00Z", usedAt: "2026-12-04T16:02:00Z", usedByExecutionId: "dep_prod" },
  ],
  auditIntegrity: { latestSeal: { sequence: 412, sealHash: "c0ffee00d15ea5e0a1b2c3d4e5f60718293a4b5c6d7e8f9012345678901a7be2", sealedThrough: "2026-12-04T17:00:00Z", signed: true, signatureKeyId: "v19-audit-2026" }, eventsCoveredBySeal: 14, eventsNotYetSealed: 0 },
};
export const CT_PACK: ReleaseEvidencePack = buildReleaseEvidencePack(CT_INPUT).pack;

/** The same release on a personal workspace: one person asks and approves, nothing sealed yet. */
export const CT_SOLO_PACK: ReleaseEvidencePack = buildReleaseEvidencePack({
  ...CT_INPUT,
  deployments: [CT_INPUT.deployments[1]],
  checkResults: [check("unit-tests", "2026-12-04T14:05:00Z")],
  approvals: [{ ...CT_INPUT.approvals![1], requiredApprovals: 1, approvals: [{ userId: "usr_maya", at: "2026-12-04T15:41:00Z", email: "maya.chen@northwind.example" }] }],
  auditIntegrity: { latestSeal: null, eventsCoveredBySeal: 0, eventsNotYetSealed: 14 },
}).pack;

/** Production approval still waiting for its second key; some records newer than the latest seal. */
export const CT_WAITING_PACK: ReleaseEvidencePack = buildReleaseEvidencePack({
  ...CT_INPUT,
  deployments: [CT_INPUT.deployments[0]],
  approvals: [CT_INPUT.approvals![0], { ...CT_INPUT.approvals![1], approvals: [CT_INPUT.approvals![1].approvals[0]], status: "pending", usedAt: null, usedByExecutionId: null }],
  auditIntegrity: { latestSeal: CT_INPUT.auditIntegrity!.latestSeal, eventsCoveredBySeal: 9, eventsNotYetSealed: 5 },
}).pack;
