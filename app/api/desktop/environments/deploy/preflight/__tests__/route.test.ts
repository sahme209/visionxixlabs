import { deploymentEvidence } from "@/lib/releaseops/deploymentEvidence";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({
  blockedRelease: vi.fn(async (): Promise<unknown> => null),
  resolveSession: vi.fn(),
  findEnvironment: vi.fn(),
  findTarget: vi.fn(),
  findRepositories: vi.fn(),
  findPolicies: vi.fn(),
  resolveToken: vi.fn(),
  resolveRef: vi.fn(),
  commitGates: vi.fn(async (): Promise<unknown> => ({ ok: true })),
  requiredApprovals: vi.fn(async () => 0),
  findApproval: vi.fn(async (): Promise<unknown> => null),
  workflowFile: vi.fn(async (..._a: unknown[]): Promise<unknown> => "present"),
}));
vi.mock("@/lib/releaseops/imageWorkflowVerification", async (orig) => ({ ...(await orig<typeof import("@/lib/releaseops/imageWorkflowVerification")>()), workflowFileAtCommit: (...a: unknown[]) => mocks.workflowFile(...a) }));
vi.mock("@/lib/releaseops/releaseGates", async (orig) => ({ ...(await orig<typeof import("@/lib/releaseops/releaseGates")>()), commitGates: mocks.commitGates }));
vi.mock("@/lib/releaseops/deployApprovals", () => ({ requiredApprovalsFor: mocks.requiredApprovals, findUsableApproval: mocks.findApproval, approvalRequestStatus: async () => "Your approval request for this commit was rejected: “Wrong build” Address it, then request approval again." }));

vi.mock("@/lib/desktop/resolveRequestDesktopSession", () => ({ resolveRequestDesktopSession: mocks.resolveSession }));
vi.mock("@/lib/db", () => ({
  prisma: {
    blockedRelease: { findUnique: mocks.blockedRelease },
    environment: { findUnique: mocks.findEnvironment },
    deploymentTarget: { findUnique: mocks.findTarget },
    serviceDeploymentTarget: { findUnique: async () => null },
    workflowDeploymentTarget: { findUnique: async () => null },
    runnerDeployTarget: { findUnique: async () => null },
    repository: { findMany: mocks.findRepositories },
    branchEnvironmentPolicy: { findMany: mocks.findPolicies },
    certificate: { findMany: async () => [{ name: "pay-edge", notAfter: new Date(Date.now() + 2 * 86_400_000) }] },
  },
}));
vi.mock("@/lib/connectors/github/resolveTenantScopedToken", async () => {
  const actual = await vi.importActual<typeof import("@/lib/connectors/github/resolveTenantScopedToken")>("@/lib/connectors/github/resolveTenantScopedToken");
  return { ...actual, resolveTenantScopedToken: mocks.resolveToken };
});
vi.mock("@/lib/connectors/github/githubWriteClient", () => ({ resolveGitReference: mocks.resolveRef }));
vi.mock("@/lib/releaseops/databaseChangeEvidence", () => ({ readDatabaseChangeEvidence: async () => ({ status: "detected", since: "a".repeat(40), paths: ["prisma/migrations/x/migration.sql"], truncated: false }) }));

function request(body: object) {
  return new NextRequest("https://visionxixlabs.com/api/desktop/environments/deploy/preflight", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

const validBody = { repositoryFullName: "acme/widgets", environmentId: "env_1", sourceRef: "main", sourceKind: "branch" };

describe("POST /api/desktop/environments/deploy/preflight", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.resolveSession.mockResolvedValue({ id: "session", userId: "user", organizationId: "org-1" });
    mocks.findEnvironment.mockResolvedValue({ id: "env_1", organizationId: "org-1" });
    mocks.findTarget.mockResolvedValue({ environmentId: "env_1", organizationId: "org-1" });
    mocks.findRepositories.mockResolvedValue([]);
    mocks.findPolicies.mockResolvedValue([]);
    mocks.resolveToken.mockResolvedValue({ ok: true, token: "scoped-token" });
    mocks.resolveRef.mockResolvedValue({ ok: true, data: { kind: "branch", ref: "main", commitSha: "abc123" } });
  });

  it("emergency preflight cannot bypass the server-required artifact promotion", async () => {
    mocks.resolveSession.mockResolvedValue({id:"session",userId:"user",organizationId:"org-1",capabilities:["deploy:production_bypass"]});
    mocks.findEnvironment.mockResolvedValue({id:"env_1",organizationId:"org-1",tier:"prod"});
    mocks.findRepositories.mockResolvedValue([{id:"repo",remoteOwner:"acme",remoteName:"widgets"}]);
    mocks.findPolicies.mockResolvedValue([{branchPattern:"*",requirePromotionFromEnvironmentId:"dev"}]);
    const {POST} = await import("../route"); const response = await POST(request({...validBody,emergencyBypass:true,bypassReason:"Explicit emergency cannot certify an artifact"}));
    expect(response.status).toBe(409); expect((await response.json()).error).toBe("branch_policy_promotion_artifact_unverified");
    expect(mocks.resolveRef).not.toHaveBeenCalled();
  });
  it("requires an admin desktop session", async () => {
    mocks.resolveSession.mockResolvedValue(undefined);
    const { POST } = await import("../route");
    expect((await POST(request(validBody))).status).toBe(401);
  });

  it("tells a signed-in member without deploy rights that their role is the reason", async () => {
    mocks.resolveSession.mockImplementation(async (_req: unknown, opts: { requiredCapability?: string }) => opts.requiredCapability ? undefined : { id: "session", userId: "viewer", organizationId: "org-1" });
    const { POST } = await import("../route");
    const response = await POST(request(validBody));
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ error: "deploy_permission_required" });
  });

  it("fails closed when no deployment target is configured", async () => {
    mocks.findTarget.mockResolvedValue(null);
    const { POST } = await import("../route");
    const response = await POST(request(validBody));
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ error: "deployment_target_not_configured" });
  });

  it("names the missing ECS deploy workflow so Deploy can offer the repository's own", async () => {
    mocks.workflowFile.mockResolvedValueOnce("missing");
    const { POST } = await import("../route");
    const response = await POST(request(validBody));
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({ ok: false, error: "ecs_workflow_missing", workflowFile: "axiom-deploy-aws-ecs.yml" });
  });
  it("returns the live source commit without dispatching anything", async () => {
    const { POST } = await import("../route");
    const response = await POST(request(validBody));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      ok: true,
      data: { evidence: deploymentEvidence("service_restart"), ready: true, blockers: [], deployMode: "restart", databaseChanges: { status: "detected", since: "a".repeat(40), paths: ["prisma/migrations/x/migration.sql"], truncated: false }, policyId: null, sourceCommitSha: "abc123", pullRequestUrl: null, governanceMode: "policy_enforced" },
    });
    expect(mocks.resolveRef).toHaveBeenCalledWith(expect.objectContaining({ installationToken: "scoped-token" }));
  });

  it("reports what the deploy would still refuse, and keeps the commit for an approval request", async () => {
    mocks.commitGates.mockResolvedValueOnce({ ok: false, error: "deployment_checks_failed", message: "Unit tests failed" });
    mocks.requiredApprovals.mockResolvedValueOnce(2);
    mocks.findApproval.mockResolvedValueOnce(null);
    const { POST } = await import("../route");
    const body = await (await POST(request(validBody))).json();
    expect(body.data).toMatchObject({ ready: false, sourceCommitSha: "abc123", blockers: [{ error: "deployment_checks_failed", message: "Unit tests failed" }, { error: "deploy_approval_required", requiredApprovals: 2, message: expect.stringContaining("was rejected: “Wrong build”") }] });
    expect(mocks.findApproval).toHaveBeenCalledWith(expect.objectContaining({ deployerUserId: expect.any(String), requiredApprovals: 2 }));
  });

  it("reports an expiring certificate as a blocker when the environment has cert-gate:on", async () => {
    mocks.findEnvironment.mockResolvedValueOnce({ id: "env_1", organizationId: "org-1", tier: "stage", slug: "staging", tags: ["cert-gate:on"] });
    const { POST } = await import("../route");
    const body = await (await POST(request(validBody))).json();
    if (!body.data) throw new Error(JSON.stringify(body));
    expect(body.data.ready).toBe(false);
    expect(body.data.blockers).toEqual(expect.arrayContaining([expect.objectContaining({ error: "certificate_expiring", message: expect.stringContaining("pay-edge") })]));
  });

  it("names the blocking checks and what to do", async () => {
    mocks.commitGates.mockResolvedValueOnce({ ok: false, error: "deployment_checks_blocking", blocked: [{ key: "signed-build", name: "Signed release build", stage: "validate", reason: "failed" }] });
    const { POST } = await import("../route");
    const body = await (await POST(request(validBody))).json();
    expect(body.data.blockers[0]).toEqual({ error: "deployment_checks_blocking", message: expect.stringContaining("Signed release build (validate): failed") });
  });

  it("refuses during a freeze before any GitHub call, like the deploy", async () => {
    mocks.findEnvironment.mockResolvedValueOnce({ id: "env_1", organizationId: "org-1", tier: "stage", changeWindowRuleJson: { freezes: [{ startUtc: "2020-01-01T00:00:00Z", endUtc: "2099-01-01T00:00:00Z", reason: "Peak sale" }] } });
    const { POST } = await import("../route");
    const response = await POST(request(validBody));
    expect(response.status).toBe(409);
    expect((await response.json()).error).toBe("deployment_freeze_active");
    expect(mocks.resolveToken).not.toHaveBeenCalled();
  });

  it("accepts the same defaults as the deploy (main, branch)", async () => {
    const { POST } = await import("../route");
    const response = await POST(request({ repositoryFullName: validBody.repositoryFullName, environmentId: validBody.environmentId }));
    expect(response.status).toBe(200);
    expect(mocks.resolveRef).toHaveBeenCalledWith(expect.objectContaining({ ref: "main", kind: "branch" }));
  });

  it("returns policy denial without leaking the installation token", async () => {
    mocks.findRepositories.mockResolvedValue([{ id: "repo_1", organizationId: "org-1", provider: "github", remoteOwner: "acme", remoteName: "widgets" }]);
    mocks.findPolicies.mockResolvedValue([{ id: "policy_1", branchPattern: "release/*", requireReleaseTag: false, requireCodeowners: false, requirePrLink: false, requireChangeTicket: false, priority: 100 }]);
    const { POST } = await import("../route");
    const response = await POST(request(validBody));
    const body = await response.json();
    expect(response.status).toBe(409);
    expect(body).toEqual({ ok: false, error: "branch_policy_no_matching_ref", policyId: null });
    expect(JSON.stringify(body)).not.toContain("scoped-token");
  });
});
