import { describe, expect, it } from "vitest";
import { buildReleaseEvidencePack, canonicalize, evidenceDigest, type ReleaseEvidencePackInput } from "../releaseEvidencePack";

const dep = (over: Record<string, unknown> = {}) => ({ id: "d1", environment: "staging", environmentTier: "staging", sourceRef: "main", triggeredByUserId: "u1", source: "desktop", status: "completed", conclusion: "success", rollbackStatus: "not_started", branchPolicyId: null, pullRequestUrl: null, workflowUrl: "https://github.com/a/b/actions/runs/1", configDigest: "abc", createdAt: "2026-11-26T10:00:00.000Z", completedAt: "2026-11-26T10:05:00.000Z", ...over });
const input = (over: Partial<ReleaseEvidencePackInput> = {}): ReleaseEvidencePackInput => ({
  organizationId: "org1", repositoryFullName: "acme/web", commitSha: "A".repeat(40), generatedAt: "2026-11-26T12:00:00.000Z",
  deployments: [dep({ id: "d2", environment: "prod", environmentTier: "prod", createdAt: "2026-11-26T11:00:00.000Z", pullRequestUrl: "https://github.com/acme/web/pull/7" }), dep()],
  checkResults: [
    { checkKey: "smoke", checkVersion: 2, stage: "staging", status: "passed", environment: "staging", runUrl: null, reportedAt: "2026-11-26T10:06:00.000Z" },
    { checkKey: "sbom-generated", checkVersion: 1, stage: "build", status: "passed", environment: null, runUrl: null, reportedAt: "2026-11-26T09:50:00.000Z" },
    { checkKey: "v19-signed-source-digest", checkVersion: 1, stage: "build", status: "passed", environment: null, runUrl: null, reportedAt: "2026-11-26T09:51:00.000Z", artifactDigest: "sha256:" + "f".repeat(64) },
  ],
  auditEvents: [],
  approvals: [{ id: "ap1", environment: "prod", requestedBy: "u1", reason: "Release 7", requiredApprovals: 2, approvals: [{ userId: "u3", at: "2026-11-26T10:40:00.000Z" }, { userId: "u2", at: "2026-11-26T10:30:00.000Z" }], status: "used", decidedNote: "CAB ok", createdAt: "2026-11-26T10:20:00.000Z", usedAt: "2026-11-26T11:00:00.000Z", usedByExecutionId: "d2" }],
  ...over,
});

describe("release evidence pack", () => {
  it("summarizes deployments, checks and environments, sorted deterministically", () => {
    const { pack } = buildReleaseEvidencePack(input());
    expect(pack.subject.commitSha).toBe("a".repeat(40));
    expect(pack.deployments.map((d) => d.id)).toEqual(["d1", "d2"]);
    expect(pack.summary).toEqual({ deployments: 2, successfulDeployments: 2, environmentsReached: ["prod", "staging"], checksPassed: 3, checksFailed: 0, auditEvents: 0, approvals: 1, artifactDigests: 1, supplyChainChecks: 2 });
    expect(pack.gaps).toEqual([]);
    // Approvers are part of the evidence, in a stable order.
    expect(pack.approvals[0].approvals.map((a) => a.userId)).toEqual(["u2", "u3"]);
  });
  it("gives the same digest for the same evidence regardless of order or export time", () => {
    const a = buildReleaseEvidencePack(input());
    const b = buildReleaseEvidencePack(input({ generatedAt: "2027-01-01T00:00:00.000Z", deployments: [...input().deployments].reverse() }));
    expect(a.digest).toBe(b.digest);
    expect(a.digest).toMatch(/^[0-9a-f]{64}$/);
    expect(buildReleaseEvidencePack(input({ checkResults: [] })).digest).not.toBe(a.digest);
    expect(JSON.parse(a.body).digest.value).toBe(a.digest);
  });
  it("lists missing evidence as gaps instead of inventing it", () => {
    const { pack } = buildReleaseEvidencePack(input({ deployments: [dep({ environment: "prod", environmentTier: "prod", configDigest: null, status: "in_progress", conclusion: null })], checkResults: [] }));
    expect(pack.gaps).toEqual([
      "No deployment check results were reported by CI for this commit.",
      "Some deployments have no recorded configuration fingerprint (dispatched before fingerprints were recorded).",
      "Some deployments have no confirmed final outcome yet.",
      "No production deployment records a branch policy or reviewed pull request.",
      "Some production deployments used no recorded deploy approval (the environment may not require one, or it was an emergency bypass).",
      "No artifact digest is recorded for this commit (deploys did not pin an image digest and no build-once artifact check reported one).",
      "No SBOM check result was reported by CI for this commit.",
      "No provenance, attestation or signature check result was reported by CI for this commit.",
    ]);
    expect(buildReleaseEvidencePack(input({ deployments: [] })).pack.gaps[0]).toMatch(/No deployment of this commit/);
  });
  it("records artifact digests, supply-chain checks and one chronological timeline", () => {
    const { pack } = buildReleaseEvidencePack(input({ deployments: [dep({ id: "d2", environment: "prod", environmentTier: "prod", createdAt: "2026-11-26T11:00:00.000Z", pullRequestUrl: "https://x/pull/7", completedAt: "2026-11-26T11:05:00.000Z", artifactDigest: "sha256:" + "a".repeat(64) })] }));
    expect(pack.artifacts.map((a) => [a.recordedBy, a.digest.slice(0, 8)])).toEqual([["check", "sha256:f"], ["deployment", "sha256:a"]]);
    expect(pack.supplyChain.map((c) => c.checkKey)).toEqual(["sbom-generated", "v19-signed-source-digest"]);
    const kinds = pack.timeline.map((t) => t.kind);
    expect(kinds).toEqual(["check.reported", "check.reported", "check.reported", "approval.requested", "approval.granted", "approval.granted", "approval.used", "deployment.started", "deployment.finished"]);
    expect(pack.timeline.map((t) => t.at)).toEqual([...pack.timeline.map((t) => t.at)].sort());
    // "design-review" is not a signing check.
    expect(buildReleaseEvidencePack(input({ checkResults: [{ checkKey: "design-review", checkVersion: 1, stage: "build", status: "passed", environment: null, runUrl: null, reportedAt: "2026-11-26T09:00:00.000Z" }] })).pack.supplyChain).toEqual([]);
  });
  it("reports audit events not yet covered by the latest audit seal", () => {
    const ev = { kind: "release.transition", subjectId: "d1", outcome: "ok", summary: "x", actorUserId: null, createdAt: "2026-11-26T10:05:00.000Z" };
    const unsealed = buildReleaseEvidencePack(input({ auditEvents: [ev], auditIntegrity: { latestSeal: null, eventsCoveredBySeal: 0, eventsNotYetSealed: 1 } })).pack;
    expect(unsealed.gaps.at(-1)).toMatch(/has not been sealed yet/);
    const partial = buildReleaseEvidencePack(input({ auditEvents: [ev], auditIntegrity: { latestSeal: { sequence: 4, sealHash: "h", sealedThrough: "2026-11-26T10:00:00.000Z", signed: true, signatureKeyId: "k" }, eventsCoveredBySeal: 0, eventsNotYetSealed: 1 } })).pack;
    expect(partial.gaps.at(-1)).toMatch(/1 of these audit events are newer than the latest audit seal/);
    expect(partial.auditIntegrity?.latestSeal?.sequence).toBe(4);
  });
  it("hashes exactly what an auditor reads back from the file", () => {
    const built = buildReleaseEvidencePack(input({ deployments: [dep({ changeTicket: undefined })] }));
    expect(evidenceDigest(JSON.parse(built.body))).toBe(built.digest);
    expect(evidenceDigest({ ...JSON.parse(built.body), signature: { jws: "x" }, verification: ["y"] })).toBe(built.digest);
    expect(evidenceDigest({ ...JSON.parse(built.body), gaps: ["edited"] })).not.toBe(built.digest);
  });
  it("canonicalizes independent of key order", () => {
    expect(canonicalize({ b: [1, { d: 1, c: 2 }], a: null })).toBe('{"a":null,"b":[1,{"c":2,"d":1}]}');
  });
});
