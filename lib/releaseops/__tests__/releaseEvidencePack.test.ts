import { describe, expect, it } from "vitest";
import { buildReleaseEvidencePack, canonicalize, evidenceDigest, guardRecordSummary, packGuardRecord, reachRecordSummary, type ReleaseEvidencePackInput } from "../releaseEvidencePack";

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
    expect(pack.summary).toEqual({ deployments: 2, successfulDeployments: 2, environmentsReached: ["prod", "staging"], checksPassed: 3, checksFailed: 0, auditEvents: 0, approvals: 1, artifactDigests: 1, supplyChainChecks: 2, previewVisits: 0, previewPictures: 0, reachRecords: 0, guardChecks: 0 });
    expect(pack.previewVisits).toEqual([]);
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

describe("looks at the release running (preview window)", () => {
  const visit = (over: Record<string, unknown> = {}) => ({
    id: "pv1", actor: "person" as const, by: "dana@acme.com", host: "staging.acme.com", approvalId: "a1", startedAt: "2026-12-01T09:40:00.000Z", endedAt: "2026-12-01T09:42:00.000Z", seconds: 120,
    liveCommitSha: "a".repeat(40), buildMatch: "same" as const, buildChanged: false, pages: [{ path: "/", title: "Home", at: "2026-12-01T09:40:01.000Z" }, { path: "/orders", title: "", at: "2026-12-01T09:41:00.000Z" }], refused: [], answeredStatus: null,
    pictures: [{ file: "previews/pv1-2.jpg", path: "/orders", takenAt: "2026-12-01T09:41:02.000Z", sha256: "2".repeat(64), bytes: 900, width: 1280, height: 800 }, { file: "previews/pv1-1.jpg", path: "/", takenAt: "2026-12-01T09:40:03.000Z", sha256: "1".repeat(64), bytes: 800, width: 1280, height: 800 }],
    ...over,
  });

  it("are part of the pack, counted, in the timeline, and covered by the digest", () => {
    const without = buildReleaseEvidencePack(input());
    const { pack, digest } = buildReleaseEvidencePack(input({ previewVisits: [visit({ id: "pv2", startedAt: "2026-12-01T09:50:00.000Z", actor: "agent", answeredStatus: 200, pictures: [] }), visit()] }));
    expect(pack.format).toBe("v19.release-evidence/v3");
    expect(pack.previewVisits.map((v) => v.id)).toEqual(["pv1", "pv2"]);
    expect(pack.previewVisits[0]!.pictures.map((p) => p.file)).toEqual(["previews/pv1-1.jpg", "previews/pv1-2.jpg"]);
    expect(pack.summary).toMatchObject({ previewVisits: 2, previewPictures: 2 });
    expect(pack.timeline.filter((t) => t.kind === "preview.visited").map((t) => t.summary)).toEqual([
      "dana@acme.com looked at staging.acme.com in the preview window for 120s, 2 pages, serving this commit, 2 pictures kept",
      "The V19 Agent (for dana@acme.com) checked staging.acme.com in the preview window for 120s, 2 pages, serving this commit, answered 200",
    ]);
    expect(pack.gaps).toEqual([]);
    expect(digest).not.toBe(without.digest);
    // A swapped picture changes its hash in the pack, and with it the digest.
    const swapped = buildReleaseEvidencePack(input({ previewVisits: [visit({ pictures: [{ ...visit().pictures[0]!, sha256: "9".repeat(64) }, visit().pictures[1]!] })] }));
    expect(swapped.digest).not.toBe(buildReleaseEvidencePack(input({ previewVisits: [visit()] })).digest);
  });

  it("say so when what was looked at was a different commit, and never invent a look", () => {
    const { pack } = buildReleaseEvidencePack(input({ previewVisits: [visit({ buildMatch: "different", liveCommitSha: "b".repeat(40), pictures: [] }), visit({ id: "pv3", host: "qa.acme.com", buildChanged: true, pictures: [] })] }));
    expect(pack.gaps).toEqual(["A look at the running release was recorded while qa.acme.com, staging.acme.com was serving a different commit, or the commit changed during the look. What was seen there was not this commit."]);
    expect(pack.timeline.find((t) => t.ref === "pv1")!.summary).toContain("serving a different commit (bbbbbbbbbbbb)");
    // No look is not a gap: an approval never requires one.
    expect(buildReleaseEvidencePack(input()).pack.gaps).toEqual([]);
  });
});

describe("what each change touched when its approval was decided (Reach)", () => {
  const record = (over: Record<string, unknown> = {}) => ({
    id: "r1", approvalId: "a1", by: "dana@acme.com", decision: "approve" as const, recordedAt: "2026-12-01T09:45:00.000Z", digest: "e".repeat(64), seen: "same" as const,
    environment: "prod", apps: ["web"], customers: ["tenant:acme"], secrets: ["DATABASE_URL@v3"], flags: ["new-checkout@25%"], codeAreas: ["database_migration"], lastTimes: 10, lastTimesWentWrong: 1,
    ...over,
  });

  it("say what the Kubernetes change review found when the approver decided", () => {
    expect(reachRecordSummary(record({ kubernetes: "stop: data-delete, cluster-admin" }))).toContain("; Kubernetes review stop: data-delete, cluster-admin (the picture they saw)");
    expect(reachRecordSummary(record({ dependencies: "look: major-bump (1 new, 2 upgraded)" }))).toContain("; dependency review look: major-bump (1 new, 2 upgraded) (the picture they saw)");
    expect(reachRecordSummary(record({ workflows: "look: id-token" }))).toContain("; workflow review look: id-token (the picture they saw)");
    expect(reachRecordSummary(record({ dockerfiles: "look: runs-as-root" }))).toContain("; Dockerfile review look: runs-as-root (the picture they saw)");
    expect(reachRecordSummary(record({ terraform: "stop: secret-in-code" }))).toContain("; Terraform review stop: secret-in-code (the picture they saw)");
    expect(reachRecordSummary(record({ commits: "4 commits; tickets PAY-12" }))).toContain("; 4 commits; tickets PAY-12");
    expect(reachRecordSummary(record())).not.toContain("Kubernetes");
  });


  it("are part of the pack, counted, in the timeline, and covered by the digest", () => {
    const without = buildReleaseEvidencePack(input());
    const { pack, digest } = buildReleaseEvidencePack(input({ reach: [record({ id: "r2", recordedAt: "2026-12-01T10:00:00.000Z", decision: "reject", seen: "not_opened", by: "lee@acme.com" }), record()] }));
    expect(pack.reach.map((r) => r.id)).toEqual(["r1", "r2"]);
    expect(pack.summary.reachRecords).toBe(2);
    expect(pack.timeline.filter((t) => t.kind === "reach.recorded").map((t) => t.summary)).toEqual([
      "Approved by dana@acme.com: reached 1 app, 1 customer label, 1 secret, 1 live flag in prod; 1 of the last 10 releases there went wrong (the picture they saw)",
      "Rejected by lee@acme.com: reached 1 app, 1 customer label, 1 secret, 1 live flag in prod; 1 of the last 10 releases there went wrong (they had not opened it)",
    ]);
    expect(pack.gaps.some((g) => g.includes("changed since the approver looked"))).toBe(false);
    expect(digest).not.toBe(without.digest);
    expect(without.pack.reach).toEqual([]);
  });

  it("lists an approval given on a picture that had changed as a gap, never a not-opened one", () => {
    const changed = buildReleaseEvidencePack(input({ reach: [record({ seen: "changed" })] }));
    expect(changed.pack.gaps.filter((g) => g.includes("changed since the approver looked"))).toHaveLength(1);
    const notOpened = buildReleaseEvidencePack(input({ reach: [record({ seen: "not_opened" })] }));
    expect(notOpened.pack.gaps.some((g) => g.includes("approver looked"))).toBe(false);
  });

  it("carries secret names and versions only", () => {
    const { body } = buildReleaseEvidencePack(input({ reach: [record()] }));
    expect(body).toContain("DATABASE_URL@v3");
    expect(body).not.toMatch(/postgres:\/\//);
  });
});

describe("production guard records (round 6)", () => {
  const SHA = "a".repeat(40);
  const subject = { repositoryFullName: "acme/web", commitSha: SHA };
  const rules = [
    { rule: "watched", status: "met", why: "web is watched." },
    { rule: "proven_below", status: "met", why: "Ran in staging for 41 minutes." },
    { rule: "no_fire", status: "met", why: "Production is healthy." },
    { rule: "someone_on_call", status: "met", why: "1 on-call rotation with people on it." },
  ];
  const row = (over: Record<string, unknown> = {}, detail: Record<string, unknown> = {}) => ({ kind: "guard.release_checked", at: "2026-11-26T10:59:00.000Z", environment: "prod", by: "dana@acme.test", detail: { commitSha: SHA, repositoryFullName: "acme/web", soakMinutes: 30, decision: "clear", rules, ...detail }, ...over });

  it("reads a let-through, a fix forward and a hold from audit rows", () => {
    expect(packGuardRecord(row(), subject)).toEqual({ at: "2026-11-26T10:59:00.000Z", environment: "prod", by: "dana@acme.test", outcome: "passed", reason: null, refusal: null, soakMinutes: 30, rules });
    expect(packGuardRecord(row({}, { decision: "fix_forward", reason: "Restores the checkout button after the bad CSS release" }), subject)).toMatchObject({ outcome: "fix_forward", reason: "Restores the checkout button after the bad CSS release" });
    const held = packGuardRecord(row({ kind: "release.gate_refused" }, { reason: "guard_rules_broken", decision: undefined, rules: [{ rule: "proven_below", status: "broken", why: "Not run below production." }] }), subject);
    expect(held).toMatchObject({ outcome: "held", refusal: "guard_rules_broken", reason: null });
  });
  it("drops rows that are not this repository and commit, other gates' refusals, and malformed rules", () => {
    expect(packGuardRecord(row({}, { commitSha: "b".repeat(40) }), subject)).toBeNull();
    expect(packGuardRecord(row({}, { repositoryFullName: "acme/other" }), subject)).toBeNull();
    expect(packGuardRecord(row({ kind: "release.gate_refused" }, { reason: "change_window_closed" }), subject)).toBeNull();
    expect(packGuardRecord(row({ detail: "nonsense" }), subject)).toBeNull();
    expect(packGuardRecord(row({}, { rules: [{ rule: "made_up", status: "met", why: "x" }, { rule: "watched", status: "great", why: "x" }, rules[0]] }), subject)!.rules).toEqual([rules[0]]);
  });
  it("are part of the pack, counted, in the timeline and covered by the digest", () => {
    const record = packGuardRecord(row(), subject)!;
    const held = packGuardRecord(row({ kind: "release.gate_refused", at: "2026-11-26T10:10:00.000Z" }, { reason: "guard_rules_broken", rules: [{ rule: "proven_below", status: "broken", why: "Ran in staging for 10 of the 30 minutes it needs." }] }), subject)!;
    const withGuard = buildReleaseEvidencePack(input({ productionGuard: [record, held] }));
    expect(withGuard.pack.productionGuard.map((g) => g.outcome)).toEqual(["held", "passed"]);
    expect(withGuard.pack.summary.guardChecks).toBe(2);
    const timeline = withGuard.pack.timeline.filter((t) => t.kind.startsWith("guard."));
    expect(timeline.map((t) => t.summary)).toEqual([
      "Production guard held it from prod (dana@acme.test): proven below production broken",
      "Production guard let it into prod (dana@acme.test): watched, proven below production for 30 minutes, no fire, someone on call",
    ]);
    expect(withGuard.pack.gaps).toEqual([]);
    expect(withGuard.digest).not.toBe(buildReleaseEvidencePack(input()).digest);
  });
  it("names production deploys the guard never let through, only once the guard decided something for the commit", () => {
    const held = packGuardRecord(row({ kind: "release.gate_refused" }, { reason: "guard_unavailable", rules: [] }), subject)!;
    expect(guardRecordSummary(held)).toBe("Production guard held it from prod (dana@acme.test): guard_unavailable");
    expect(buildReleaseEvidencePack(input({ productionGuard: [held] })).pack.gaps).toContain("No production guard check is recorded for the deployment to prod (the guard was off there, or it was an emergency bypass).");
    expect(buildReleaseEvidencePack(input()).pack.gaps).toEqual([]);
    // A rollback never passes through the guard, so it is not a gap.
    const rollbackOnly = input({ productionGuard: [held], deployments: [dep({ id: "r1", environment: "prod", environmentTier: "prod", rollbackOf: "d0", pullRequestUrl: "https://github.com/acme/web/pull/7" }), dep()] });
    expect(buildReleaseEvidencePack(rollbackOnly).pack.gaps.some((g) => g.startsWith("No production guard check"))).toBe(false);
  });
});
