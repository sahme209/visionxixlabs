import { custodyRecordOf, type CustodyRecord } from "@/lib/releaseops/custodyThread";
import { buildReleaseEvidencePack, type ReleaseEvidencePackInput } from "@/lib/releaseops/releaseEvidencePack";

/**
 * Sample release for the Custody thread picture on the public security page: production with
 * two approvers, then a sealed record. Every name here is made up and the dates are
 * fixed. Server only: the pack builder uses node:crypto, so the page builds the record and hands it
 * to the client picture.
 */
const check = (checkKey: string, reportedAt: string) => ({ checkKey, checkVersion: 1, stage: "pre_deploy", status: "passed", environment: null, runUrl: null, reportedAt });
const deployment = { sourceRef: "main", triggeredByUserId: "usr_maya", source: "desktop", status: "completed", conclusion: "success", rollbackStatus: "none", branchPolicyId: "bp_1", pullRequestUrl: null, workflowUrl: null };
const request = { requestedBy: "usr_maya", requestedByEmail: "maya.chen@northwind.example", reason: "Refund retries", status: "approved", decidedNote: null };

const SAMPLE: ReleaseEvidencePackInput = {
  organizationId: "org_sample", repositoryFullName: "northwind/payments-api", commitSha: "4f9c2e17a0b3d5c6e7f8091a2b3c4d5e6f708192", generatedAt: "2026-12-04T18:00:00Z",
  deployments: [
    { ...deployment, id: "dep_prod", environment: "Production", environmentTier: "prod", configDigest: "sha256:bb", createdAt: "2026-12-04T16:02:00Z", completedAt: "2026-12-04T16:11:00Z" },
  ],
  checkResults: [check("unit-tests", "2026-12-04T14:05:00Z"), check("integration-tests", "2026-12-04T14:09:00Z"), check("sbom", "2026-12-04T14:11:00Z"), check("cosign-signature", "2026-12-04T14:12:00Z")],
  auditEvents: Array.from({ length: 14 }, (_, i) => ({ kind: "deployment.event", subjectId: `e${i}`, outcome: "ok", summary: "event", actorUserId: null, createdAt: `2026-12-04T15:${String(10 + i).padStart(2, "0")}:00Z` })),
  approvals: [
    { ...request, id: "apr_prod", environment: "Production", requiredApprovals: 2, approvers: "release managers", approvals: [{ userId: "usr_omar", at: "2026-12-04T15:41:00Z", email: "omar.haddad@northwind.example" }, { userId: "usr_priya", at: "2026-12-04T15:58:00Z", email: "priya.nair@northwind.example" }], createdAt: "2026-12-04T15:30:00Z", usedAt: "2026-12-04T16:02:00Z", usedByExecutionId: "dep_prod" },
  ],
  auditIntegrity: { latestSeal: { sequence: 412, sealHash: "c0ffee00d15ea5e0a1b2c3d4e5f60718293a4b5c6d7e8f9012345678901a7be2", sealedThrough: "2026-12-04T17:00:00Z", signed: true, signatureKeyId: "sample-key" }, eventsCoveredBySeal: 14, eventsNotYetSealed: 0 },
};

export function custodySampleRecord(): CustodyRecord {
  return custodyRecordOf(buildReleaseEvidencePack(SAMPLE).pack);
}
