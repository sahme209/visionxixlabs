// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
const m = vi.hoisted(() => ({ ctx: vi.fn(), exec: vi.fn(), env: vi.fn(), results: vi.fn(), events: vi.fn(), audit: vi.fn(), approvals: vi.fn(), sign: vi.fn(), seal: vi.fn() }));
vi.mock("@/lib/auth/currentContext", () => ({ currentContext: m.ctx }));
vi.mock("@/lib/audit/secureAudit", () => ({ record: m.audit }));
vi.mock("@/lib/db", () => ({ prisma: { deploymentExecution: { findMany: m.exec }, environment: { findMany: m.env }, deploymentCheckResult: { findMany: m.results }, auditEvent: { findMany: m.events }, deployApprovalRequest: { findMany: m.approvals }, approverGroup: { findMany: async () => [] }, user: { findMany: async () => [{ id: "u2", email: "u2@bank.test" }] }, apiKey: { findMany: async () => [] }, auditSeal: { findFirst: m.seal } } }));
vi.mock("server-only", () => ({}));
// The V19 services section has its own tests (releaseServices*); here every service reads as not set up.
vi.mock("@/lib/releaseops/releaseServicesRead", () => ({ readReleaseServices: vi.fn(async () => ({ runnerTests: [], secretsRead: [], flagFlips: [], watch: [], incidents: [], unreadable: [], setUp: { runner: false, secrets: false, flags: false, watch: false, onCall: false } })) }));
// V19 Watch comparisons have their own tests (watchVerification*); here nothing was compared.
vi.mock("@/lib/releaseops/watchVerificationRead", () => ({ readWatchVerification: vi.fn(async () => ({ comparisons: [], actions: [], readable: true })) }));
vi.mock("@/lib/deployCalendar/calendarStore", () => ({ slotsForEvidence: vi.fn(async () => ({ slots: [], slotRequired: new Set<string>() })) }));
vi.mock("@/lib/credentials/credentialSigner", () => ({ signDeployToken: m.sign }));
import { GET } from "../route";

const SHA = "b".repeat(40);
const call = (q: string) => GET(new NextRequest(`http://localhost/api/control/releases/evidence-pack?${q}`));
beforeEach(() => {
  vi.clearAllMocks();
  m.ctx.mockResolvedValue({ isAuthenticated: true, organizationId: "org1", userId: "u1", roles: ["member"] });
  m.exec.mockResolvedValue([{ id: "d1", environmentId: "e1", sourceRef: "main", triggeredByUserId: "u1", source: "desktop", status: "completed", conclusion: "success", rollbackStatus: "not_started", branchPolicyId: "bp1", pullRequestUrl: null, workflowUrl: null, configDigest: "cfg", createdAt: new Date("2026-11-26T10:00:00Z"), completedAt: new Date("2026-11-26T10:03:00Z") }]);
  m.env.mockResolvedValue([{ id: "e1", name: "Production", tier: "prod" }]);
  m.results.mockResolvedValue([{ checkKey: "smoke", checkVersion: 1, stage: "production", status: "passed", environmentSlug: "prod", runUrl: null, reportedAt: new Date("2026-11-26T10:04:00Z") }]);
  m.approvals.mockResolvedValue([{ id: "ap1", environmentId: "e1", requestedBy: "u1", reason: "Release", requiredApprovals: 2, approvals: [{ userId: "u2", at: "2026-11-26T09:00:00Z" }, { userId: "u3", at: "2026-11-26T09:05:00Z" }], status: "used", decidedNote: null, createdAt: new Date("2026-11-26T08:50:00Z"), usedAt: new Date("2026-11-26T10:00:00Z"), usedByExecutionId: "d1" }]);
  m.sign.mockResolvedValue(null);
  m.seal.mockResolvedValue({ sequence: 3, sealHash: "s".repeat(64), toCreatedAt: new Date("2026-11-26T12:00:00Z"), signature: "sig", signatureKeyId: "kid1" });
  m.events.mockResolvedValue([{ kind: "release.transition", subjectId: "d1", outcome: "ok", summary: "Deployed", actorUserId: "u1", createdAt: new Date("2026-11-26T10:03:00Z") }]);
});
describe("GET /api/control/releases/evidence-pack", () => {
  it("downloads a scoped, digested pack and audits the export", async () => {
    const r = await call(`repository=acme/web&commit=${SHA}&format=json`);
    expect(r.status).toBe(200);
    expect(r.headers.get("content-disposition")).toBe(`attachment; filename="v19-evidence-acme-web-${SHA.slice(0, 12)}.json"`);
    const body = await r.json();
    expect(body.format).toBe("v19.release-evidence/v3");
    expect(body.auditIntegrity).toMatchObject({ latestSeal: { sequence: 3, signed: true }, eventsCoveredBySeal: 1, eventsNotYetSealed: 0 });
    expect(body.signature).toBeUndefined();
    expect(body.verification[1]).toMatch(/not signed/);
    expect(body.timeline.length).toBeGreaterThan(0);
    expect(body.summary).toMatchObject({ deployments: 1, environmentsReached: ["Production"], checksPassed: 1, auditEvents: 1, approvals: 1 });
    expect(body.approvals[0]).toMatchObject({ environment: "Production", requiredApprovals: 2, usedByExecutionId: "d1", approvals: [{ userId: "u2", email: "u2@bank.test" }, { userId: "u3", email: null }], approvers: "Owners and admins" });
    expect(body.gaps).toEqual([
      "No artifact digest is recorded for this commit (deploys did not pin an image digest and no build-once artifact check reported one).",
      "No SBOM check result was reported by CI for this commit.",
      "No provenance, attestation or signature check result was reported by CI for this commit.",
    ]);
    expect(r.headers.get("x-v19-evidence-digest")).toBe(body.digest.value);
    expect(m.exec).toHaveBeenCalledWith(expect.objectContaining({ where: { organizationId: "org1", repositoryFullName: "acme/web", sourceCommitSha: { in: [SHA, SHA] } } }));
    expect(m.events).toHaveBeenCalledWith(expect.objectContaining({ where: { organizationId: "org1", subjectId: { in: ["d1"] } } }));
    expect(m.audit).toHaveBeenCalledWith(expect.objectContaining({ action: "audit.export", entityRef: `release_evidence:acme/web@${SHA}` }));
  });
  it("downloads a signed zip for auditors by default", async () => {
    m.sign.mockResolvedValueOnce(`${Buffer.from(JSON.stringify({ alg: "RS256", kid: "k1" })).toString("base64url")}.e30.c2ln`);
    const r = await call(`repository=acme/web&commit=${SHA}`);
    expect(r.status).toBe(200);
    expect(r.headers.get("content-type")).toBe("application/zip");
    expect(r.headers.get("content-disposition")).toBe(`attachment; filename="v19-evidence-acme-web-${SHA.slice(0, 12)}.zip"`);
    const bytes = Buffer.from(await r.arrayBuffer());
    expect(bytes.subarray(0, 2).toString()).toBe("PK");
    for (const name of ["evidence.json", "VERIFY.md", "timeline.csv", "signature.jws", "verify-evidence.mjs"]) expect(bytes.includes(Buffer.from(name))).toBe(true);
    expect(m.sign).toHaveBeenCalledWith(expect.objectContaining({ aud: "v19:release-evidence", sub: `org:org1:release-evidence:acme/web@${SHA}` }));
    expect((await call(`repository=acme/web&commit=${SHA}&format=pdf`)).status).toBe(400);
  });
  it("requires membership, a repository and a full commit, and reports unavailable stores", async () => {
    m.ctx.mockResolvedValueOnce({ isAuthenticated: false });
    expect((await call(`repository=acme/web&commit=${SHA}`)).status).toBe(403);
    expect((await call(`repository=acme&commit=${SHA}`)).status).toBe(400);
    expect((await call("repository=acme/web&commit=abc123")).status).toBe(400);
    m.exec.mockRejectedValueOnce(new Error("db"));
    expect((await call(`repository=acme/web&commit=${SHA}`)).status).toBe(503);
  });
});
