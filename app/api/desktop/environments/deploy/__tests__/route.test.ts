import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({
  resolveVariables: vi.fn(async (): Promise<unknown> => []),
  blockedRelease: vi.fn(async (): Promise<unknown> => null),
  releaseRequest: vi.fn(async (): Promise<unknown> => null),
  secretAlerts: vi.fn(async (): Promise<unknown> => ({ ok: true, data: { open: 0, alertNumbers: [] } })),
  resolveRequestDesktopSession: vi.fn(),
  findEnvironment: vi.fn(),
  installation: vi.fn(),
  snapshot: vi.fn(),
  enrollment: vi.fn(),
  findTarget: vi.fn(),
  resolveTenantScopedToken: vi.fn(),
  dispatchWorkflow: vi.fn(),
  resolveGitReference: vi.fn(),
  findRepositories: vi.fn(),
  findBranchPolicies: vi.fn(),
  findReleases: vi.fn(async (): Promise<unknown[]> => []),
  webhook: vi.fn(async () => ({})),
  recordAudit: vi.fn(async (
    _repo: import("@/lib/releaseops/auditEventResponder").AuditEventRepo,
    _input: import("@/lib/releaseops/auditEventResponder").AppendAuditEventInput,
  ) => true),
  reserveDeploymentDispatch: vi.fn(),
  releaseDeploymentDispatch: vi.fn(),
  settleDeploymentDispatch: vi.fn(),
  configSnapshot: vi.fn(async () => ({ recorded: true, digest: "d", count: 0 })),
  checkGate: vi.fn(async (): Promise<unknown> => ({ ok: true, satisfied: [], notEnforceable: [] })),
  ringGate: vi.fn(async (): Promise<unknown> => ({ ok: true, ring: null })),
  serviceTarget: vi.fn(async (): Promise<unknown> => null),
  workflowTarget: vi.fn(async (): Promise<unknown> => null),
  hostingTarget: vi.fn(async (..._a: unknown[]): Promise<unknown> => null),
  startHosted: vi.fn(async (..._a: unknown[]): Promise<boolean> => true),
  runnerTarget: vi.fn(async (..._a: unknown[]): Promise<unknown> => null),
  deployProcess: vi.fn(async (..._a: unknown[]): Promise<unknown> => ({ ok: true, pipeline: { image: "node:24-bookworm", timeoutMinutes: 20, env: { REGION: "us-east-1" }, packages: [], steps: [{ name: "Migrate", run: "npm run migrate", timeoutMinutes: 10 }, { name: "Ship", run: "./ship.sh", timeoutMinutes: 10 }], secrets: ["deploy-key"] } })),
  startRunner: vi.fn(async (..._a: unknown[]): Promise<string | null> => "dpl_job12345678"),
  workflowFile: vi.fn(async (..._a: unknown[]): Promise<unknown> => "present"),
  digestResult: vi.fn(async (): Promise<unknown> => null),
  updateExecution: vi.fn(async () => ({ count: 1 })),
  findExecution: vi.fn(async (..._a: unknown[]): Promise<unknown> => null),
  verifyWorkflow: vi.fn(async (..._a: unknown[]): Promise<unknown> => ({ ok: true })),
  ticket: vi.fn(async (): Promise<unknown> => null),
  members: vi.fn(async (): Promise<unknown[]> => [{ userId: "user-1", role: "owner" }]),
  bypassRequests: vi.fn(async (): Promise<unknown[]> => []),
  approvalClaim: vi.fn(async () => ({ count: 1 })),
  sloSamples: vi.fn(async (): Promise<unknown[]> => []),
  incidentCount: vi.fn(async (): Promise<number> => 0),
  certificates: vi.fn(async (): Promise<unknown[]> => []),
  independence: vi.fn(async (..._a: unknown[]): Promise<unknown> => ({ ok: true, independentApprovers: 1, writersChecked: 1 })),
  hardening: vi.fn(async (): Promise<unknown> => ({ ok: true, data: { branch: "main", classic: null, rules: [], actions: { allowed_actions: "all" }, pushProtection: "disabled" } })),
}));

vi.mock("@/lib/deployLanes/laneStore", () => ({ enterLaneForV19Deploy: async () => ({ ok: true, claimId: null }), attachLaneExecution: async () => undefined, abandonLaneClaim: async () => undefined }));
vi.mock("@/lib/releaseops/imageWorkflowVerification", () => ({ verifyImageWorkflowAtCommit: (...a: unknown[]) => mocks.verifyWorkflow(...a), workflowFileAtCommit: (...a: unknown[]) => mocks.workflowFile(...a) }));
vi.mock("@/lib/runnerDeploy/runnerDeployStore", () => ({ runnerTargetFor: (...a: unknown[]) => mocks.runnerTarget(...a), readDeployProcessAt: (...a: unknown[]) => mocks.deployProcess(...a), startRunnerDeploy: (...a: unknown[]) => mocks.startRunner(...a) }));
vi.mock("@/lib/hosting/hostingStore", () => ({ hostingTargetFor: (...a: unknown[]) => mocks.hostingTarget(...a), startHostedRollout: (...a: unknown[]) => mocks.startHosted(...a) }));
vi.mock("@/lib/desktop/resolveRequestDesktopSession", () => ({
  resolveRequestDesktopSession: mocks.resolveRequestDesktopSession,
}));
const scope = vi.hoisted(() => ({ refusal: vi.fn(async (..._a: unknown[]): Promise<null | { status: 403 | 503; error: string; message: string }> => null) }));
vi.mock("@/lib/iam/environmentScopeServer", () => ({ environmentScopeRefusal: scope.refusal }));
vi.mock("@/lib/db", () => ({
  prisma: {
    blockedRelease: { findUnique: mocks.blockedRelease },
    tauriDeploymentRequest: { findFirst: mocks.releaseRequest },
    $queryRaw: mocks.snapshot,
    gitHubInstallation: {findFirst:mocks.installation},
    environment: { findUnique: mocks.findEnvironment },
    durableAgentWorkflow: { findMany: mocks.enrollment },
    deploymentTarget: { findUnique: mocks.findTarget },
    repository: { findMany: mocks.findRepositories },
    branchEnvironmentPolicy: { findMany: mocks.findBranchPolicies },
    release: { findMany: mocks.findReleases },
    deploymentIncident: { findMany: async () => [], count: mocks.incidentCount },
    serviceDeploymentTarget: { findUnique: mocks.serviceTarget },
    workflowDeploymentTarget: { findUnique: mocks.workflowTarget },
    deploymentCheckResult: { findMany: mocks.digestResult },
    deploymentCheck: { findMany: async () => [] },
    deploymentExecution: { updateMany: mocks.updateExecution, findFirst: (...a: unknown[]) => mocks.findExecution(...a) },
    orgMembership: { findMany: mocks.members },
    deployApprovalRequest: { findMany: mocks.bypassRequests, updateMany: mocks.approvalClaim },
    changeTicketRecord: { findMany: async () => { const r = await mocks.ticket(); return r ? [r] : []; } },
    apiKey: { findFirst: async () => ({ createdBy: "itsm-admin" }) },
    sloSample: { findMany: mocks.sloSamples },
    certificate: { findMany: mocks.certificates },
  },
}));
vi.mock("@/lib/connectors/github/resolveTenantScopedToken", async () => {
  const actual = await vi.importActual<typeof import("@/lib/connectors/github/resolveTenantScopedToken")>(
    "@/lib/connectors/github/resolveTenantScopedToken",
  );
  return { ...actual, resolveTenantScopedToken: mocks.resolveTenantScopedToken };
});
vi.mock("@/lib/releaseops/independentApprovalGate", () => ({ checkSeparation: (...a: unknown[]) => mocks.independence(...a) }));
vi.mock("@/lib/connectors/github/githubWriteClient", () => ({
  dispatchWorkflow: mocks.dispatchWorkflow,
  resolveGitReference: mocks.resolveGitReference,
  getOpenSecretScanningAlerts: mocks.secretAlerts,
  getRepositoryHardeningFacts: mocks.hardening,
}));
vi.mock("@/lib/releaseops/auditEventResponder", async () => {
  const actual = await vi.importActual<typeof import("@/lib/releaseops/auditEventResponder")>(
    "@/lib/releaseops/auditEventResponder",
  );
  return { ...actual, appendAuditEvent: mocks.recordAudit };
});
vi.mock("@/lib/releaseops/deploymentConfigSnapshot", async (orig) => ({ ...(await orig<typeof import("@/lib/releaseops/deploymentConfigSnapshot")>()), recordDeploymentConfigSnapshot: mocks.configSnapshot, resolveDeploymentVariables: mocks.resolveVariables }));
vi.mock("@/lib/releaseops/deploymentCheckGateStore", () => ({ readDeploymentCheckGate: mocks.checkGate }));
vi.mock("@/lib/releaseops/ringGate", () => ({ readRingGate: mocks.ringGate }));
vi.mock("@/lib/webhooks/dispatchWebhookEvent", () => ({ dispatchWebhookEvent: mocks.webhook }));
vi.mock("@/lib/billing/deploymentDispatchReservation", () => ({
  reserveDeploymentDispatch: mocks.reserveDeploymentDispatch,
  releaseDeploymentDispatch: mocks.releaseDeploymentDispatch,
  settleDeploymentDispatch: mocks.settleDeploymentDispatch,
}));

function request(body: object) {
  return new NextRequest("https://visionxixlabs.com/api/desktop/environments/deploy", {
    method: "POST",
    headers: { "content-type": "application/json", "idempotency-key": "test-deploy-key" },
    body: JSON.stringify(body),
  });
}

const session = { id: "sess-1", userId: "user-1", organizationId: "org-1", credentialKind: "desktop_session" as const, capabilities: ["deploy:execute"] };
const adminSession = { ...session, capabilities: ["deploy:execute", "deploy:production_bypass"] };
const target = { id: "dt_1", organizationId: "org-1", environmentId: "env_1", provider: "aws", roleArn: "arn:aws:iam::123456789012:role/axiom-deploy", region: "us-east-2", ecsCluster: "axiom-prod-cluster", ecsService: "axiom-web-service" };

describe("POST /api/desktop/environments/deploy", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.installation.mockReset().mockResolvedValue({id:"connection",githubInstallationId:"123",updatedAt:new Date("2026-11-01T00:00:00Z"),revokedAt:null,suspendedAt:null});
    mocks.snapshot.mockReset().mockResolvedValue([{sessionId:session.id,userId:session.userId,organizationId:session.organizationId,sessionLive:true,sessionExpiresAt:new Date(Date.now()+60000),role:"admin",acceptedAt:new Date(),connectionId:"connection",githubInstallationId:"123",connectionRevision:new Date("2026-11-01T00:00:00Z"),connectionRevokedAt:null,connectionSuspendedAt:null,connectionStatus:"active",enrolled:false}]);
    mocks.enrollment.mockReset().mockResolvedValue([]);
    mocks.resolveRequestDesktopSession.mockResolvedValue(session);
    mocks.findRepositories.mockResolvedValue([]);
    mocks.findBranchPolicies.mockResolvedValue([]);
    mocks.resolveGitReference.mockResolvedValue({ ok: true, data: { kind: "branch", ref: "main", commitSha: "sha-main" } });
    mocks.reserveDeploymentDispatch.mockResolvedValue({
      ok: true,
      reused: false,
      reservation: { id: "exec-1" },
      planId: "free",
      used: 0,
      limit: 10,
    });
    mocks.releaseDeploymentDispatch.mockResolvedValue(true);
    mocks.members.mockResolvedValue([{ userId: "user-1", role: "owner" }]);
    mocks.bypassRequests.mockResolvedValue([]);
    mocks.settleDeploymentDispatch.mockResolvedValue(false);
  });

  it("refuses explicit artifact promotion before reserving or dispatching even for an emergency restart", async () => {
    mocks.resolveRequestDesktopSession.mockResolvedValue(adminSession);
    mocks.findEnvironment.mockResolvedValue({id:"env_1",organizationId:"org-1",tier:"prod"});
    mocks.findTarget.mockResolvedValue(target);
    mocks.resolveTenantScopedToken.mockResolvedValue({ok:true,token:"fixture"});
    const {POST} = await import("../route");
    const response = await POST(request({repositoryFullName:"acme/widgets",environmentId:"env_1",sourceRef:"main",sourceKind:"branch",promotedFromExecutionId:"successful-same-source",emergencyBypass:true,bypassReason:"Emergency restart does not attest an artifact"}));
    expect(response.status).toBe(409);
    expect((await response.json()).error).toBe("branch_policy_promotion_artifact_unverified");
    expect(mocks.reserveDeploymentDispatch).not.toHaveBeenCalled(); expect(mocks.dispatchWorkflow).not.toHaveBeenCalled();
  });

  it("emergency restart cannot omit the ID to bypass a server-required promotion", async () => {
    mocks.resolveRequestDesktopSession.mockResolvedValue(adminSession);
    mocks.findEnvironment.mockResolvedValue({id:"env_1",organizationId:"org-1",tier:"prod"}); mocks.findTarget.mockResolvedValue(target);
    mocks.resolveTenantScopedToken.mockResolvedValue({ok:true,token:"fixture"});
    mocks.findRepositories.mockResolvedValue([{id:"repo",remoteOwner:"acme",remoteName:"widgets"}]);
    mocks.findBranchPolicies.mockResolvedValue([{branchPattern:"*",requirePromotionFromEnvironmentId:"dev"}]);
    const {POST} = await import("../route"); const response = await POST(request({repositoryFullName:"acme/widgets",environmentId:"env_1",sourceRef:"main",sourceKind:"branch",emergencyBypass:true,bypassReason:"Emergency must not fabricate artifact promotion"}));
    expect(response.status).toBe(409); expect((await response.json()).error).toBe("branch_policy_promotion_artifact_unverified");
    expect(mocks.reserveDeploymentDispatch).not.toHaveBeenCalled(); expect(mocks.dispatchWorkflow).not.toHaveBeenCalled();
  });
  it("requires a desktop session", async () => {
    mocks.resolveRequestDesktopSession.mockResolvedValue(undefined);
    const { POST } = await import("../route");
    const res = await POST(request({ repositoryFullName: "acme/widgets", environmentId: "env_1" }));
    expect(res.status).toBe(401);
  });

  it("rejects an invalid payload", async () => {
    const { POST } = await import("../route");
    const res = await POST(request({ repositoryFullName: "acme/widgets" }));
    expect(res.status).toBe(400);
  });

  it("404s when the environment doesn't exist or belongs to another org", async () => {
    mocks.findEnvironment.mockResolvedValue(null);
    const { POST } = await import("../route");
    const res = await POST(request({ repositoryFullName: "acme/widgets", environmentId: "env_1" }));
    expect(res.status).toBe(404);
  });

  it("refuses an environment the deployer's custom role doesn't cover, emergency bypass included, and an unreadable limit", async () => {
    mocks.findEnvironment.mockResolvedValue({ id: "env_1", organizationId: "org-1", tier: "prod", tags: [] });
    const { POST } = await import("../route");
    scope.refusal.mockResolvedValueOnce({ status: 403, error: "environment_outside_role", message: "Your role doesn't cover this environment." });
    const res = await POST(request({ repositoryFullName: "acme/widgets", environmentId: "env_1", emergencyBypass: true, bypassReason: "Outage on checkout, reverting now" }));
    expect(res.status).toBe(403);
    expect((await res.json()).error).toBe("environment_outside_role");
    expect(scope.refusal).toHaveBeenCalledWith("org-1", "user-1", "env_1");
    scope.refusal.mockResolvedValueOnce({ status: 503, error: "role_scope_unavailable", message: "Try again." });
    expect((await POST(request({ repositoryFullName: "acme/widgets", environmentId: "env_1" }))).status).toBe(503);
  });

  it("409s when no deployment target is configured for the environment", async () => {
    mocks.findEnvironment.mockResolvedValue({ id: "env_1", organizationId: "org-1" });
    mocks.findTarget.mockResolvedValue(null);
    const { POST } = await import("../route");
    const res = await POST(request({ repositoryFullName: "acme/widgets", environmentId: "env_1" }));
    expect(res.status).toBe(409);
  });

  it("refuses before dispatch, naming the file, when the repository lacks the ECS deploy workflow", async () => {
    mocks.findEnvironment.mockResolvedValue({ id: "env_1", organizationId: "org-1" });
    mocks.findTarget.mockResolvedValue(target);
    mocks.resolveTenantScopedToken.mockResolvedValue({ ok: true, token: "installation-token" });
    mocks.workflowFile.mockResolvedValueOnce("missing");
    const { POST } = await import("../route");
    const res = await POST(request({ repositoryFullName: "acme/widgets", environmentId: "env_1" }));
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ ok: false, error: "ecs_workflow_missing", workflowFile: "axiom-deploy-aws-ecs.yml" });
    expect(mocks.workflowFile).toHaveBeenCalledWith(expect.objectContaining({ workflowFile: "axiom-deploy-aws-ecs.yml" }));
    expect(mocks.dispatchWorkflow).not.toHaveBeenCalled();
  });
  it("dispatches the workflow with the target's config and audits it", async () => {
    mocks.findEnvironment.mockResolvedValue({ id: "env_1", organizationId: "org-1" });
    mocks.findTarget.mockResolvedValue(target);
    mocks.resolveTenantScopedToken.mockResolvedValue({ ok: true, token: "installation-token" });
    mocks.dispatchWorkflow.mockResolvedValue({ ok: true, data: { workflowRunId: "123", runUrl: "https://api.github.test/runs/123", htmlUrl: "https://github.test/runs/123" } });

    const { POST } = await import("../route");
    const res = await POST(request({ repositoryFullName: "acme/widgets", environmentId: "env_1" }));
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.ok).toBe(true);
    expect(mocks.dispatchWorkflow).toHaveBeenCalledWith(expect.objectContaining({
      owner: "acme", repo: "widgets",
      ref: "main",
      inputs: { role_arn: target.roleArn, region: target.region, cluster: target.ecsCluster, service: target.ecsService },
      installationToken: "installation-token",
    }));
    const auditCall = mocks.recordAudit.mock.calls[0][1];
    expect(auditCall.kind).toBe("release.deploy_triggered");
    expect(JSON.stringify(auditCall)).not.toContain("installation-token");
    expect(mocks.configSnapshot).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ organizationId: "org-1", environmentId: "env_1" }));
    expect(mocks.configSnapshot.mock.invocationCallOrder[0]).toBeLessThan(mocks.dispatchWorkflow.mock.invocationCallOrder[0]);
  });

  it("runs the customer's own workflow for a workflow target, with environment, commit and digest", async () => {
    const digest = "sha256:" + "d".repeat(64);
    mocks.findEnvironment.mockResolvedValue({ id: "env_1", organizationId: "org-1", slug: "staging", tier: "stage" });
    mocks.workflowTarget.mockResolvedValueOnce({ organizationId: "org-1", workflowFile: "deploy.yml" });
    mocks.digestResult.mockResolvedValueOnce([{ artifactDigest: digest, status: "passed" }]);
    mocks.resolveTenantScopedToken.mockResolvedValue({ ok: true, token: "installation-token" });
    mocks.dispatchWorkflow.mockResolvedValue({ ok: true, data: { workflowRunId: "125", runUrl: null, htmlUrl: "https://github.test/runs/125" } });
    const { POST } = await import("../route");
    const res = await POST(request({ repositoryFullName: "acme/widgets", environmentId: "env_1" }));
    expect(res.status).toBe(200);
    expect(mocks.findTarget).not.toHaveBeenCalled();
    expect(mocks.dispatchWorkflow).toHaveBeenCalledWith(expect.objectContaining({ workflowFile: "deploy.yml", inputs: expect.objectContaining({ environment: "staging", digest, v19_execution: expect.any(String), commit: expect.any(String) }) }));
    expect(mocks.updateExecution).toHaveBeenCalledWith(expect.objectContaining({ data: { deployMode: "workflow", artifactDigest: digest } }));
  });

  it("hands a hosted app's exact image and plain variables to its hosting server instead of starting a workflow", async () => {
    const digest = "sha256:" + "e".repeat(64);
    const hosted = { id: "ht1", organizationId: "org-1", environmentId: "env_1", repositoryFullName: "acme/widgets", serverId: "srv1", slot: "widgets-staging", imageRepository: "ghcr.io/acme/widgets", port: 3000, healthPath: "/health", domains: ["staging.example.com"], serverStatus: "active" };
    mocks.findEnvironment.mockResolvedValue({ id: "env_1", organizationId: "org-1", slug: "staging", tier: "stage", tags: [] });
    mocks.hostingTarget.mockResolvedValueOnce(hosted);
    mocks.digestResult.mockResolvedValueOnce([{ artifactDigest: digest, status: "passed" }]);
    mocks.resolveTenantScopedToken.mockResolvedValue({ ok: true, token: "installation-token" });
    mocks.resolveVariables.mockResolvedValueOnce([{ key: "API_URL", value: "https://api.example", source: "environment" }]);
    const { POST } = await import("../route");
    const res = await POST(request({ repositoryFullName: "acme/widgets", environmentId: "env_1" }));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.data.evidence).toMatchObject({ requestedOperation: "hosted_deploy", requestedArtifactDigest: digest, statusScope: "hosting_agent" });
    expect(mocks.dispatchWorkflow).not.toHaveBeenCalled();
    expect(mocks.startHosted).toHaveBeenCalledWith(expect.objectContaining({ executionId: "exec-1", target: hosted, image: `ghcr.io/acme/widgets@${digest}`, digest, config: [["API_URL", "https://api.example"]] }));
    // A server without a connected agent refuses before anything is reserved; no digest refuses too.
    mocks.reserveDeploymentDispatch.mockClear(); mocks.startHosted.mockClear();
    mocks.hostingTarget.mockResolvedValueOnce({ ...hosted, serverStatus: "pending" });
    const offline = await POST(request({ repositoryFullName: "acme/widgets", environmentId: "env_1" }));
    expect(offline.status).toBe(409);
    expect((await offline.json()).error).toBe("hosting_server_not_connected");
    mocks.hostingTarget.mockResolvedValueOnce(hosted);
    mocks.digestResult.mockResolvedValueOnce([]);
    const unpinned = await POST(request({ repositoryFullName: "acme/widgets", environmentId: "env_1" }));
    expect(unpinned.status).toBe(409);
    expect(mocks.reserveDeploymentDispatch).not.toHaveBeenCalled();
    expect(mocks.startHosted).not.toHaveBeenCalled();
  });

  it("hands the exact commit and its .v19/deploy.json, with the environment's variables, to the V19 Runner instead of a workflow", async () => {
    const runner = { id: "rt1", organizationId: "org-1", environmentId: "env_1", repositoryFullName: "acme/widgets", serverId: "srv1", serverIds: [], rolloutWindow: null, servers: [{ id: "srv1", name: "build-1", ready: true, platform: "linux" }], window: { kind: "all" }, serverName: "build-1", serverReady: true, notReady: [], rolloutLabel: "On one server" };
    mocks.findEnvironment.mockResolvedValue({ id: "env_1", organizationId: "org-1", slug: "staging", tier: "stage", tags: [] });
    mocks.runnerTarget.mockResolvedValueOnce(runner);
    mocks.digestResult.mockResolvedValue([]);
    mocks.resolveTenantScopedToken.mockResolvedValue({ ok: true, token: "installation-token" });
    mocks.resolveVariables.mockResolvedValueOnce([{ key: "API_URL", value: "https://api.example", source: "environment" }, { key: "lower-case", value: "x", source: "environment" }]);
    const { POST } = await import("../route");
    const res = await POST(request({ repositoryFullName: "acme/widgets", environmentId: "env_1" }));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.data.evidence).toMatchObject({ requestedOperation: "runner_deploy", statusScope: "v19_runner" });
    expect(body.data.runnerJobId).toBe("dpl_job12345678");
    expect(mocks.dispatchWorkflow).not.toHaveBeenCalled();
    expect(mocks.findTarget).not.toHaveBeenCalled();
    const call = mocks.startRunner.mock.calls[0][0] as { executionId: string; target: unknown; pipeline: { env: Record<string, string>; steps: unknown[] }; skippedVariables: string[]; commitSha: string };
    expect(call.executionId).toBe("exec-1");
    expect(call.target).toBe(runner);
    expect(call.pipeline.env).toMatchObject({ REGION: "us-east-1", API_URL: "https://api.example", V19_ENVIRONMENT: "staging", V19_EXECUTION: "exec-1", V19_REPOSITORY: "acme/widgets", V19_COMMIT: call.commitSha });
    expect(call.pipeline.steps).toHaveLength(2);
    expect(call.skippedVariables).toEqual(["lower-case"]);
  });

  it("refuses a runner deploy before reserving anything when the server isn't ready or the commit has no valid process file", async () => {
    const runner = { id: "rt1", organizationId: "org-1", environmentId: "env_1", repositoryFullName: "acme/widgets", serverId: "srv1", serverIds: [], rolloutWindow: null, servers: [{ id: "srv1", name: "build-1", ready: false, platform: "linux" }], window: { kind: "all" }, serverName: "build-1", serverReady: false, notReady: ["build-1"], rolloutLabel: "On one server" };
    mocks.findEnvironment.mockResolvedValue({ id: "env_1", organizationId: "org-1", slug: "staging", tier: "stage", tags: [] });
    mocks.resolveTenantScopedToken.mockResolvedValue({ ok: true, token: "installation-token" });
    mocks.digestResult.mockResolvedValue([]);
    mocks.reserveDeploymentDispatch.mockClear(); mocks.startRunner.mockClear();
    mocks.runnerTarget.mockResolvedValueOnce(runner);
    const { POST } = await import("../route");
    const offline = await POST(request({ repositoryFullName: "acme/widgets", environmentId: "env_1" }));
    expect(offline.status).toBe(409);
    expect((await offline.json()).error).toBe("runner_server_not_ready");
    mocks.runnerTarget.mockResolvedValueOnce({ ...runner, serverReady: true, notReady: [] });
    mocks.deployProcess.mockResolvedValueOnce({ ok: false, error: "deploy_process_missing" });
    const missing = await POST(request({ repositoryFullName: "acme/widgets", environmentId: "env_1" }));
    expect(missing.status).toBe(409);
    const body = await missing.json();
    expect(body.error).toBe("deploy_process_missing");
    expect(body.message).toContain(".v19/deploy.json");
    mocks.runnerTarget.mockResolvedValueOnce({ ...runner, serverReady: true, notReady: [] });
    mocks.deployProcess.mockResolvedValueOnce({ ok: false, error: "deploy_process_invalid:pipeline_no_steps" });
    const invalid = await POST(request({ repositoryFullName: "acme/widgets", environmentId: "env_1" }));
    expect((await invalid.json()).error).toBe("deploy_process_invalid");
    // A Linux process never goes to a Windows runner (and the other way round): said before anything is reserved.
    mocks.runnerTarget.mockResolvedValueOnce({ ...runner, serverReady: true, servers: runner.servers.map((s) => ({ ...s, platform: "windows" as const })) });
    const mismatch = await POST(request({ repositoryFullName: "acme/widgets", environmentId: "env_1" }));
    expect(mismatch.status).toBe(409);
    const mismatchBody = await mismatch.json();
    expect(mismatchBody.error).toBe("runner_platform_mismatch");
    expect(mismatchBody.message).toContain("build-1 is a Windows runner");
    expect(mocks.reserveDeploymentDispatch).not.toHaveBeenCalled();
    expect(mocks.startRunner).not.toHaveBeenCalled();
  });

  it("passes the environment's resolved variables as v19_variables with workflow-variables:on, and records exactly those", async () => {
    mocks.findEnvironment.mockResolvedValue({ id: "env_1", organizationId: "org-1", slug: "staging", tier: "stage", tags: ["workflow-variables:on"] });
    mocks.workflowTarget.mockResolvedValue({ organizationId: "org-1", workflowFile: "deploy.yml" });
    mocks.digestResult.mockResolvedValue([]);
    mocks.resolveTenantScopedToken.mockResolvedValue({ ok: true, token: "installation-token" });
    mocks.dispatchWorkflow.mockResolvedValue({ ok: true, data: { workflowRunId: "126", runUrl: null, htmlUrl: "https://github.test/runs/126" } });
    const resolved = [{ key: "API_URL", value: "https://api.staging.example", source: "environment" }, { key: "DB_PASSWORD", value: "secret://aws-sm/prod/db", source: "workspace" }];
    mocks.resolveVariables.mockResolvedValueOnce(resolved);
    const { POST } = await import("../route");
    const res = await POST(request({ repositoryFullName: "acme/widgets", environmentId: "env_1" }));
    expect(res.status).toBe(200);
    expect(mocks.dispatchWorkflow).toHaveBeenCalledWith(expect.objectContaining({ inputs: expect.objectContaining({ v19_variables: JSON.stringify({ API_URL: "https://api.staging.example", DB_PASSWORD: "secret://aws-sm/prod/db" }) }) }));
    expect(mocks.configSnapshot).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ resolved }));
    // Unreadable variables refuse before anything is reserved; without the tag the input is never sent.
    mocks.dispatchWorkflow.mockClear(); mocks.reserveDeploymentDispatch.mockClear();
    mocks.resolveVariables.mockRejectedValueOnce(new Error("db"));
    const down = await POST(request({ repositoryFullName: "acme/widgets", environmentId: "env_1" }));
    expect(down.status).toBe(503);
    expect((await down.json()).error).toBe("workflow_variables_unavailable");
    expect(mocks.reserveDeploymentDispatch).not.toHaveBeenCalled();
    mocks.findEnvironment.mockResolvedValue({ id: "env_1", organizationId: "org-1", slug: "staging", tier: "stage", tags: [] });
    expect((await POST(request({ repositoryFullName: "acme/widgets", environmentId: "env_1" }))).status).toBe(200);
    expect(mocks.dispatchWorkflow.mock.calls.at(-1)?.[0].inputs).not.toHaveProperty("v19_variables");
    mocks.workflowTarget.mockReset().mockResolvedValue(null);
  });

  it("refuses a promotion when the ref no longer points at the commit that succeeded", async () => {
    mocks.findEnvironment.mockResolvedValue({ id: "env_1", organizationId: "org-1", slug: "prod", tier: "prod" });
    mocks.workflowTarget.mockResolvedValueOnce({ organizationId: "org-1", workflowFile: "deploy.yml" });
    mocks.resolveTenantScopedToken.mockResolvedValue({ ok: true, token: "installation-token" });
    mocks.digestResult.mockResolvedValueOnce([]);
    mocks.findExecution.mockResolvedValue({ id: "p1", status: "completed", conclusion: "success", repositoryFullName: "acme/widgets", sourceCommitSha: "f".repeat(40), artifactDigest: null, workflowRunId: null });
    const { POST } = await import("../route");
    const res = await POST(request({ repositoryFullName: "acme/widgets", environmentId: "env_1", promotedFromExecutionId: "p1" }));
    expect(res.status).toBe(409);
    expect((await res.json()).error).toBe("branch_policy_promotion_commit_mismatch");
    expect(mocks.reserveDeploymentDispatch).not.toHaveBeenCalled();
    expect(mocks.dispatchWorkflow).not.toHaveBeenCalled();
    mocks.findExecution.mockResolvedValue(null);
  });

  it("refuses a workflow target whose workflow file isn't in the commit", async () => {
    mocks.findEnvironment.mockResolvedValue({ id: "env_1", organizationId: "org-1", slug: "staging", tier: "stage" });
    mocks.workflowTarget.mockResolvedValueOnce({ organizationId: "org-1", workflowFile: "deploy.yml" });
    mocks.workflowFile.mockResolvedValueOnce("missing");
    mocks.resolveTenantScopedToken.mockResolvedValue({ ok: true, token: "installation-token" });
    const { POST } = await import("../route");
    const res = await POST(request({ repositoryFullName: "acme/widgets", environmentId: "env_1" }));
    expect(res.status).toBe(409);
    expect((await res.json()).error).toBe("workflow_file_missing");
    expect(mocks.dispatchWorkflow).not.toHaveBeenCalled();
  });

  it("deploys the exact image digest through a service target and records it", async () => {
    const digest = "sha256:" + "b".repeat(64);
    mocks.findEnvironment.mockResolvedValue({ id: "env_1", organizationId: "org-1" });
    mocks.serviceTarget.mockResolvedValueOnce({ organizationId: "org-1", roleArn: target.roleArn, region: target.region, ecsCluster: "c", ecsService: "checkout", containerName: "app", imageRepository: "123456789012.dkr.ecr.us-east-1.amazonaws.com/checkout" });
    mocks.digestResult.mockResolvedValueOnce([{ artifactDigest: digest, status: "passed" }]);
    mocks.resolveTenantScopedToken.mockResolvedValue({ ok: true, token: "installation-token" });
    mocks.dispatchWorkflow.mockResolvedValue({ ok: true, data: { workflowRunId: "124", runUrl: null, htmlUrl: "https://github.test/runs/124" } });
    const { POST } = await import("../route");
    const res = await POST(request({ repositoryFullName: "acme/widgets", environmentId: "env_1" }));
    expect(res.status).toBe(200);
    expect(mocks.findTarget).not.toHaveBeenCalled();
    expect(mocks.dispatchWorkflow).toHaveBeenCalledWith(expect.objectContaining({
      workflowFile: "v19-deploy-aws-ecs-image.yml",
      inputs: expect.objectContaining({ service: "checkout", container: "app", image: `123456789012.dkr.ecr.us-east-1.amazonaws.com/checkout@${digest}` }),
    }));
    expect(mocks.updateExecution).toHaveBeenCalledWith(expect.objectContaining({ data: { deployMode: "image", artifactDigest: digest } }));
  });

  it("refuses an image deploy when the repository's workflow differs from V19's template", async () => {
    const digest = "sha256:" + "b".repeat(64);
    mocks.findEnvironment.mockResolvedValue({ id: "env_1", organizationId: "org-1" });
    mocks.serviceTarget.mockResolvedValueOnce({ organizationId: "org-1", roleArn: target.roleArn, region: target.region, ecsCluster: "c", ecsService: "checkout", containerName: "app", imageRepository: "ghcr.io/acme/checkout" });
    mocks.digestResult.mockResolvedValueOnce([{ artifactDigest: digest, status: "passed" }]);
    mocks.verifyWorkflow.mockResolvedValueOnce({ ok: false, error: "image_workflow_modified" });
    mocks.resolveTenantScopedToken.mockResolvedValue({ ok: true, token: "installation-token" });
    const { POST } = await import("../route");
    const res = await POST(request({ repositoryFullName: "acme/widgets", environmentId: "env_1" }));
    expect(res.status).toBe(409);
    expect((await res.json()).error).toBe("image_workflow_modified");
    expect(mocks.dispatchWorkflow).not.toHaveBeenCalled();
  });

  it("refuses an image deploy when CI reported no build digest for the commit", async () => {
    mocks.findEnvironment.mockResolvedValue({ id: "env_1", organizationId: "org-1" });
    mocks.serviceTarget.mockResolvedValueOnce({ organizationId: "org-1", roleArn: target.roleArn, region: target.region, ecsCluster: "c", ecsService: "checkout", containerName: "app", imageRepository: "ghcr.io/acme/checkout" });
    mocks.digestResult.mockResolvedValueOnce([]);
    mocks.resolveTenantScopedToken.mockResolvedValue({ ok: true, token: "installation-token" });
    const { POST } = await import("../route");
    const res = await POST(request({ repositoryFullName: "acme/widgets", environmentId: "env_1" }));
    expect(res.status).toBe(409);
    expect((await res.json()).error).toBe("artifact_digest_required");
    expect(mocks.dispatchWorkflow).not.toHaveBeenCalled();
  });

  it("refuses to dispatch while blocking deployment checks have not passed for this commit", async () => {
    mocks.checkGate.mockResolvedValueOnce({ ok: false, blocked: [{ key: "health-probe", name: "Health probe", stage: "validate", reason: "no_result" }], satisfied: [], notEnforceable: [] });
    mocks.findEnvironment.mockResolvedValue({ id: "env_1", organizationId: "org-1" });
    mocks.findTarget.mockResolvedValue(target);
    mocks.resolveTenantScopedToken.mockResolvedValue({ ok: true, token: "installation-token" });
    const { POST } = await import("../route");
    const res = await POST(request({ repositoryFullName: "acme/widgets", environmentId: "env_1" }));
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ error: "deployment_checks_blocking", blocked: [{ key: "health-probe", reason: "no_result" }] });
    expect(mocks.reserveDeploymentDispatch).not.toHaveBeenCalled();
    expect(mocks.dispatchWorkflow).not.toHaveBeenCalled();
  });

  it("requires an approved change ticket where the environment asks for one, and records it", async () => {
    mocks.findEnvironment.mockResolvedValue({ id: "env_1", organizationId: "org-1", slug: "production", changeTicketRule: { provider: "servicenow" } });
    mocks.findTarget.mockResolvedValue(target);
    mocks.resolveTenantScopedToken.mockResolvedValue({ ok: true, token: "installation-token" });
    mocks.dispatchWorkflow.mockResolvedValue({ ok: true, data: { workflowRunId: "1", htmlUrl: "https://github.com/acme/widgets/actions/runs/1" } });
    const { POST } = await import("../route");
    const none = await POST(request({ repositoryFullName: "acme/widgets", environmentId: "env_1" }));
    expect(none.status).toBe(409);
    expect(await none.json()).toMatchObject({ error: "change_ticket_required" });
    mocks.ticket.mockResolvedValueOnce({ provider: "servicenow", ticketKey: "CHG0012345", state: "rejected", environmentSlug: null, commitSha: null, windowStart: null, windowEnd: null, createdAt: new Date() });
    expect(await (await POST(request({ repositoryFullName: "acme/widgets", environmentId: "env_1", changeTicket: "CHG0012345" }))).json()).toMatchObject({ error: "change_ticket_not_approved", state: "rejected" });
    expect(mocks.reserveDeploymentDispatch).not.toHaveBeenCalled();
    mocks.ticket.mockResolvedValueOnce({ provider: "servicenow", ticketKey: "CHG0012345", state: "approved", environmentSlug: "production", commitSha: null, windowStart: null, windowEnd: null, createdAt: new Date() });
    const ok = await POST(request({ repositoryFullName: "acme/widgets", environmentId: "env_1", changeTicket: "CHG0012345" }));
    expect(ok.status).toBe(200);
    expect(mocks.updateExecution).toHaveBeenCalledWith(expect.objectContaining({ data: { changeTicket: "CHG0012345" } }));
  });

  it("refuses outside the environment change window and during a freeze before any GitHub work", async () => {
    const { POST } = await import("../route");
    mocks.findEnvironment.mockResolvedValue({ id: "env_1", organizationId: "org-1", tier: "prod", changeWindowRuleJson: { freezes: [{ startUtc: "2000-01-01T00:00:00Z", endUtc: "2999-01-01T00:00:00Z", reason: "Release freeze" }] } });
    let res = await POST(request({ repositoryFullName: "acme/widgets", environmentId: "env_1" }));
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ error: "deployment_freeze_active", freezeReason: "Release freeze" });
    expect(mocks.recordAudit).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ kind: "release.gate_refused", subjectId: "env_1", outcome: "rejected", detailJson: { reason: "deployment_freeze_active", repositoryFullName: "acme/widgets" } }));
    expect(mocks.webhook).toHaveBeenCalledWith(expect.objectContaining({ organizationId: "org-1", eventKind: "deployment.blocked", data: expect.objectContaining({ environmentId: "env_1", repositoryFullName: "acme/widgets", reason: "deployment_freeze_active", freezeReason: "Release freeze" }) }));
    mocks.findEnvironment.mockResolvedValue({ id: "env_1", organizationId: "org-1", tier: "prod", changeWindowRuleJson: { utcWindows: [{ start: "9am", end: "5pm" }] } });
    res = await POST(request({ repositoryFullName: "acme/widgets", environmentId: "env_1" }));
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ error: "change_window_unreadable" });
    expect(mocks.findTarget).not.toHaveBeenCalled();
    expect(mocks.resolveTenantScopedToken).not.toHaveBeenCalled();
    expect(mocks.dispatchWorkflow).not.toHaveBeenCalled();
  });

  it("asks for a reason before a production deployment during a stability warning", async () => {
    const { POST } = await import("../route");
    const day = (d: number) => new Date(Date.now() - d * 86_400_000);
    mocks.findEnvironment.mockResolvedValue({ id: "env_1", organizationId: "org-1", tier: "prod", changeWindowRuleJson: null });
    mocks.findReleases.mockResolvedValue([{ id: "r1", status: "failed", actualDeployEnd: day(1) }, { id: "r2", status: "failed", actualDeployEnd: day(1) }, { id: "r3", status: "rolled_back", actualDeployEnd: day(2) }]);
    const res = await POST(request({ repositoryFullName: "acme/widgets", environmentId: "env_1" }));
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ error: "stability_warning_active", message: expect.stringContaining("3 of 3 releases") });
    expect(mocks.findTarget).not.toHaveBeenCalled();
    mocks.findReleases.mockResolvedValue([]);
  });

  it("refuses a branch, or a tag outside the range, on an environment with a version rule", async () => {
    const { POST } = await import("../route");
    mocks.findEnvironment.mockResolvedValue({ id: "env_1", organizationId: "org-1", tier: "prod", tags: ["version-rule:>=2.0.0 <3.0.0"], changeWindowRuleJson: null });
    const branch = await POST(request({ repositoryFullName: "acme/widgets", environmentId: "env_1" }));
    expect(branch.status).toBe(409);
    expect(await branch.json()).toMatchObject({ error: "version_rule_requires_tag" });
    const tag = await POST(request({ repositoryFullName: "acme/widgets", environmentId: "env_1", sourceRef: "v3.1.0", sourceKind: "tag" }));
    expect(await tag.json()).toMatchObject({ error: "version_rule_not_met", rule: ">=2.0.0 <3.0.0" });
    expect(mocks.findTarget).not.toHaveBeenCalled();
  });

  it("refuses to deploy a blocked commit and says why, and fails closed when blocks can't be read", async () => {
    mocks.findEnvironment.mockResolvedValue({ id: "env_1", organizationId: "org-1" });
    mocks.findTarget.mockResolvedValue(target);
    mocks.resolveTenantScopedToken.mockResolvedValue({ ok: true, token: "installation-token" });
    mocks.blockedRelease.mockResolvedValueOnce({ reason: "Data loss bug (INC-412)", createdAt: new Date(), unblockedAt: null });
    const { POST } = await import("../route");
    const res = await POST(request({ repositoryFullName: "acme/widgets", environmentId: "env_1" }));
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ error: "release_blocked", message: expect.stringContaining("INC-412") });
    expect(mocks.blockedRelease).toHaveBeenCalledWith(expect.objectContaining({ where: { organizationId_repositoryFullName_commitSha: { organizationId: "org-1", repositoryFullName: "acme/widgets", commitSha: "sha-main" } } }));
    expect(mocks.dispatchWorkflow).not.toHaveBeenCalled();
    mocks.blockedRelease.mockRejectedValueOnce(new Error("db"));
    const down = await POST(request({ repositoryFullName: "acme/widgets", environmentId: "env_1" }));
    expect(down.status).toBe(503);
    expect(mocks.dispatchWorkflow).not.toHaveBeenCalled();
    mocks.blockedRelease.mockResolvedValueOnce({ reason: "old", createdAt: new Date(), unblockedAt: new Date() });
    mocks.dispatchWorkflow.mockResolvedValue({ ok: true, data: { workflowRunId: "123", runUrl: "https://api.github.test/runs/123", htmlUrl: "https://github.test/runs/123" } });
    expect((await POST(request({ repositoryFullName: "acme/widgets", environmentId: "env_1" }))).status).toBe(200);
  });

  it("records the release request a deploy carries out, and refuses one it can't belong to", async () => {
    mocks.findEnvironment.mockResolvedValue({ id: "env_1", organizationId: "org-1" });
    mocks.findTarget.mockResolvedValue(target);
    mocks.resolveTenantScopedToken.mockResolvedValue({ ok: true, token: "installation-token" });
    mocks.dispatchWorkflow.mockResolvedValue({ ok: true, data: { workflowRunId: "123", runUrl: "https://api.github.test/runs/123", htmlUrl: "https://github.test/runs/123" } });
    const { POST } = await import("../route");
    const open = { id: "req_1", status: "submitted", submittedAt: new Date(), closedAt: null, intakeJson: { repositoryUrls: ["https://github.com/acme/widgets"] } };
    mocks.releaseRequest.mockResolvedValueOnce(open);
    expect((await POST(request({ repositoryFullName: "acme/widgets", environmentId: "env_1", releaseRequestId: "req_1" }))).status).toBe(200);
    expect(mocks.releaseRequest).toHaveBeenCalledWith(expect.objectContaining({ where: { id: "req_1", organizationId: "org-1" } }));
    expect(mocks.updateExecution).toHaveBeenCalledWith(expect.objectContaining({ data: { releaseRequestId: "req_1" } }));
    vi.clearAllMocks();
    mocks.findEnvironment.mockResolvedValue({ id: "env_1", organizationId: "org-1" });
    mocks.releaseRequest.mockResolvedValueOnce({ ...open, intakeJson: { repositoryUrls: ["https://github.com/acme/other"] } });
    const mismatch = await POST(request({ repositoryFullName: "acme/widgets", environmentId: "env_1", releaseRequestId: "req_1" }));
    expect(mismatch.status).toBe(409);
    expect(await mismatch.json()).toMatchObject({ error: "release_request_repository_mismatch" });
    mocks.releaseRequest.mockResolvedValueOnce({ ...open, closedAt: new Date(), status: "closed" });
    expect(await (await POST(request({ repositoryFullName: "acme/widgets", environmentId: "env_1", releaseRequestId: "req_1" }))).json()).toMatchObject({ error: "release_request_closed" });
    mocks.releaseRequest.mockResolvedValueOnce(null);
    expect((await POST(request({ repositoryFullName: "acme/widgets", environmentId: "env_1", releaseRequestId: "req_1" }))).status).toBe(404);
    mocks.releaseRequest.mockRejectedValueOnce(new Error("db"));
    expect((await POST(request({ repositoryFullName: "acme/widgets", environmentId: "env_1", releaseRequestId: "req_1" }))).status).toBe(503);
    expect((await POST(request({ repositoryFullName: "acme/widgets", environmentId: "env_1", releaseRequestId: "bad id!" }))).status).toBe(400);
    expect(mocks.dispatchWorkflow).not.toHaveBeenCalled();
  });

  it("refuses any deploy to a closed preview environment", async () => {
    const { POST } = await import("../route");
    mocks.findEnvironment.mockResolvedValue({ id: "env_1", organizationId: "org-1", tier: "dev", tags: ["preview", "preview:pr-7", "preview:closed"], changeWindowRuleJson: null });
    const res = await POST(request({ repositoryFullName: "acme/widgets", environmentId: "env_1" }));
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ error: "preview_environment_closed" });
    expect(mocks.findTarget).not.toHaveBeenCalled();
  });

  it("refuses a production deploy while a service's error budget is exhausted, unless slo-gate:off", async () => {
    const { POST } = await import("../route");
    const hour = (h: number) => new Date(Math.floor(Date.now() / 3_600_000) * 3_600_000 - h * 3_600_000);
    mocks.findEnvironment.mockResolvedValue({ id: "env_1", organizationId: "org-1", tier: "prod", tags: ["slo:99.9"], changeWindowRuleJson: null });
    mocks.sloSamples.mockResolvedValue([{ service: "checkout", hourStart: hour(3), good: 9_900, total: 10_000 }, { service: "search", hourStart: hour(3), good: 10_000, total: 10_000 }]);
    const res = await POST(request({ repositoryFullName: "acme/widgets", environmentId: "env_1" }));
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ error: "error_budget_exhausted", services: ["checkout"], message: expect.stringContaining("99.9% error budget") });
    expect(mocks.findTarget).not.toHaveBeenCalled();
    expect(mocks.webhook).toHaveBeenCalledWith(expect.objectContaining({ eventKind: "deployment.blocked", data: expect.objectContaining({ reason: "error_budget_exhausted" }) }));

    mocks.findEnvironment.mockResolvedValue({ id: "env_1", organizationId: "org-1", tier: "prod", tags: ["slo:99.9", "slo-gate:off"], changeWindowRuleJson: null });
    const reportOnly = await POST(request({ repositoryFullName: "acme/widgets", environmentId: "env_1" }));
    expect((await reportOnly.json()).error).not.toBe("error_budget_exhausted");

    mocks.findEnvironment.mockResolvedValue({ id: "env_1", organizationId: "org-1", tier: "prod", tags: ["slo:99.9"], changeWindowRuleJson: null });
    mocks.sloSamples.mockRejectedValueOnce(new Error("down"));
    const unreadable = await POST(request({ repositoryFullName: "acme/widgets", environmentId: "env_1" }));
    expect(unreadable.status).toBe(503);
    expect(await unreadable.json()).toMatchObject({ error: "slo_storage_unavailable" });
    mocks.sloSamples.mockResolvedValue([]);
  });

  it("turns high deploy risk into approvals when the environment enforces risk", async () => {
    const { POST } = await import("../route");
    mocks.findEnvironment.mockResolvedValue({ id: "env_1", organizationId: "org-1", tier: "staging", tags: ["risk-gate:on"], changeWindowRuleJson: null });
    mocks.findTarget.mockResolvedValue(target);
    mocks.resolveTenantScopedToken.mockResolvedValue({ ok: true, token: "installation-token" });
    mocks.incidentCount.mockResolvedValue(1);
    const res = await POST(request({ repositoryFullName: "acme/widgets", environmentId: "env_1" }));
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ error: "deploy_approval_required", requiredApprovals: 1, risk: { level: "high", reasons: expect.arrayContaining(["an incident is open", "no earlier successful deploy here to roll back to"]) } });
    expect(mocks.dispatchWorkflow).not.toHaveBeenCalled();
    mocks.incidentCount.mockResolvedValue(0);
  });

  it("separation of duties: a deploy rule requiring an independent approver refuses approvals from people who worked on the change", async () => {
    const { POST } = await import("../route");
    const policy = { id: "policy_sod", branchPattern: "main", requireReleaseTag: false, requireCodeowners: false, requirePrLink: false, requireChangeTicket: false, requirePromotionFromEnvironmentId: null, requireTestsPassing: false, requireIndependentApprover: true, priority: 100 };
    mocks.findTarget.mockResolvedValue(target);
    mocks.resolveTenantScopedToken.mockResolvedValue({ ok: true, token: "installation-token" });
    mocks.findRepositories.mockResolvedValue([{ id: "repo_1", organizationId: "org-1", provider: "github", remoteOwner: "acme", remoteName: "widgets" }]);
    mocks.findBranchPolicies.mockResolvedValue([policy]);
    // No approval rule on the environment: the rule has nothing to act on, so it fails closed.
    mocks.findEnvironment.mockResolvedValue({ id: "env_1", organizationId: "org-1", tier: "staging", tags: [], changeWindowRuleJson: null });
    mocks.independence.mockResolvedValueOnce({ ok: false, error: "independent_approval_rule_missing", message: "This repository's deploy rule requires an approver who didn't work on the change, but the environment requires no approval.", agents: [] });
    const missing = await POST(request({ repositoryFullName: "acme/widgets", environmentId: "env_1", sourceRef: "main", sourceKind: "branch" }));
    expect(missing.status).toBe(409);
    expect(await missing.json()).toMatchObject({ error: "independent_approval_rule_missing" });
    expect(mocks.independence).toHaveBeenLastCalledWith(expect.objectContaining({ rules: { independentApprover: true, agentChanges: false }, requiredApprovals: 0 }));
    // One approval required (risk), and the approver wrote part of the change.
    mocks.findEnvironment.mockResolvedValue({ id: "env_1", organizationId: "org-1", tier: "staging", tags: ["risk-gate:on"], changeWindowRuleJson: null });
    mocks.incidentCount.mockResolvedValue(1);
    mocks.members.mockResolvedValue([{ userId: "user-1", role: "owner" }, { userId: "user-2", role: "admin" }]);
    mocks.bypassRequests.mockResolvedValue([{ id: "appr_1", requestedBy: "user-1", approverGroupId: null, approvals: [{ userId: "user-2", at: new Date().toISOString() }] }]);
    mocks.independence.mockResolvedValueOnce({ ok: false, error: "approver_wrote_change", conflicts: [{ userId: "user-2", label: "Robin", roles: ["author"] }], independentApprovers: 0, requiredApprovals: 1, message: "Separation of duties: Robin (wrote a commit) worked on it." });
    const refused = await POST(request({ repositoryFullName: "acme/widgets", environmentId: "env_1", sourceRef: "main", sourceKind: "branch" }));
    expect(refused.status).toBe(409);
    expect(await refused.json()).toMatchObject({ error: "approver_wrote_change", conflicts: [{ userId: "user-2", roles: ["author"] }] });
    expect(mocks.independence).toHaveBeenCalledWith(expect.objectContaining({ owner: "acme", repo: "widgets", commitSha: "sha-main", approverUserIds: ["user-2"], requiredApprovals: 1 }));
    expect(mocks.dispatchWorkflow).not.toHaveBeenCalled();
    expect(mocks.approvalClaim).not.toHaveBeenCalled();
    // GitHub couldn't list the change: unavailable, not a pass.
    mocks.independence.mockResolvedValueOnce({ ok: false, error: "change_writers_unverifiable", message: "couldn't list" });
    const unknown = await POST(request({ repositoryFullName: "acme/widgets", environmentId: "env_1", sourceRef: "main", sourceKind: "branch" }));
    expect(unknown.status).toBe(503);
    expect(mocks.dispatchWorkflow).not.toHaveBeenCalled();
    mocks.incidentCount.mockResolvedValue(0);
    mocks.bypassRequests.mockResolvedValue([]);
  });

  it("refuses while the repository has open secret-scanning alerts when the environment opts in", async () => {
    const { POST } = await import("../route");
    mocks.findEnvironment.mockResolvedValue({ id: "env_1", organizationId: "org-1", tier: "staging", tags: ["secret-scan-gate:on"], changeWindowRuleJson: null });
    mocks.findTarget.mockResolvedValue(target);
    mocks.resolveTenantScopedToken.mockResolvedValue({ ok: true, token: "installation-token" });
    mocks.secretAlerts.mockResolvedValueOnce({ ok: true, data: { open: 2, alertNumbers: [7, 9] } });
    const res = await POST(request({ repositoryFullName: "acme/widgets", environmentId: "env_1" }));
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ error: "open_secret_alerts", open: 2, alertNumbers: [7, 9] });
    expect(mocks.dispatchWorkflow).not.toHaveBeenCalled();
    mocks.secretAlerts.mockResolvedValueOnce({ ok: false, error: "github_403: Resource not accessible by integration" });
    expect(await (await POST(request({ repositoryFullName: "acme/widgets", environmentId: "env_1" }))).json()).toMatchObject({ error: "secret_scanning_permission_missing" });
  });

  it("refuses a repository whose settings let code ship unreviewed when the environment opts in", async () => {
    const { POST } = await import("../route");
    mocks.findEnvironment.mockResolvedValue({ id: "env_1", organizationId: "org-1", slug: "prod", tier: "staging", tags: ["repo-hardening:on"], changeWindowRuleJson: null });
    mocks.findTarget.mockResolvedValue(target);
    mocks.resolveTenantScopedToken.mockResolvedValue({ ok: true, token: "installation-token" });
    const res = await POST(request({ repositoryFullName: "acme/widgets", environmentId: "env_1" }));
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ error: "repository_not_hardened", branch: "main", findings: expect.arrayContaining([expect.objectContaining({ code: "reviews_not_required", blocking: true })]) });
    expect(mocks.hardening).toHaveBeenCalledWith(expect.objectContaining({ owner: "acme", repo: "widgets", branch: "main", installationToken: "installation-token" }));
    expect(mocks.dispatchWorkflow).not.toHaveBeenCalled();
    mocks.hardening.mockResolvedValueOnce({ ok: false, error: "github_403: Resource not accessible by integration" });
    expect(await (await POST(request({ repositoryFullName: "acme/widgets", environmentId: "env_1" }))).json()).toMatchObject({ error: "repository_hardening_permission_missing" });
    mocks.hardening.mockResolvedValueOnce({ ok: false, error: "github_502: bad gateway" });
    expect((await POST(request({ repositoryFullName: "acme/widgets", environmentId: "env_1" }))).status).toBe(503);
  });

  it("refuses while an environment certificate expires within a week when the environment opts in", async () => {
    const { POST } = await import("../route");
    mocks.findEnvironment.mockResolvedValue({ id: "env_1", organizationId: "org-1", slug: "prod", tier: "staging", tags: ["cert-gate:on"], changeWindowRuleJson: null });
    mocks.findTarget.mockResolvedValue(target);
    mocks.resolveTenantScopedToken.mockResolvedValue({ ok: true, token: "installation-token" });
    mocks.certificates.mockResolvedValueOnce([{ name: "api", notAfter: new Date(Date.now() + 2 * 86_400_000) }]);
    const res = await POST(request({ repositoryFullName: "acme/widgets", environmentId: "env_1" }));
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ error: "certificate_expiring", certificates: [{ name: "api" }] });
    expect(mocks.certificates).toHaveBeenCalledWith(expect.objectContaining({ where: { organizationId: "org-1", environment: "prod", archivedAt: null } }));
    expect(mocks.dispatchWorkflow).not.toHaveBeenCalled();
    mocks.certificates.mockRejectedValueOnce(new Error("db"));
    expect((await POST(request({ repositoryFullName: "acme/widgets", environmentId: "env_1" }))).status).toBe(503);
  });

  it("refuses a later ring until the previous ring deployed this commit", async () => {
    mocks.ringGate.mockResolvedValueOnce({ ok: false, ring: 1, previousRing: 0, reason: "previous_ring_not_deployed" });
    mocks.findEnvironment.mockResolvedValue({ id: "env_1", organizationId: "org-1" });
    mocks.findTarget.mockResolvedValue(target);
    mocks.resolveTenantScopedToken.mockResolvedValue({ ok: true, token: "installation-token" });
    const { POST } = await import("../route");
    const res = await POST(request({ repositoryFullName: "acme/widgets", environmentId: "env_1" }));
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ error: "previous_ring_not_deployed", ring: 1, previousRing: 0 });
    expect(mocks.dispatchWorkflow).not.toHaveBeenCalled();
  });

  it("fails closed when deployment checks cannot be read", async () => {
    mocks.checkGate.mockResolvedValueOnce("unavailable");
    mocks.findEnvironment.mockResolvedValue({ id: "env_1", organizationId: "org-1" });
    mocks.findTarget.mockResolvedValue(target);
    mocks.resolveTenantScopedToken.mockResolvedValue({ ok: true, token: "installation-token" });
    const { POST } = await import("../route");
    const res = await POST(request({ repositoryFullName: "acme/widgets", environmentId: "env_1" }));
    expect(res.status).toBe(503);
    expect(mocks.dispatchWorkflow).not.toHaveBeenCalled();
  });

  it("still dispatches when the configuration snapshot cannot be recorded", async () => {
    mocks.configSnapshot.mockResolvedValueOnce({ recorded: false, reason: "unavailable" } as never);
    mocks.findEnvironment.mockResolvedValue({ id: "env_1", organizationId: "org-1" });
    mocks.findTarget.mockResolvedValue(target);
    mocks.resolveTenantScopedToken.mockResolvedValue({ ok: true, token: "installation-token" });
    mocks.dispatchWorkflow.mockResolvedValue({ ok: true, data: { workflowRunId: "124", runUrl: "https://api.github.test/runs/124", htmlUrl: "https://github.test/runs/124" } });
    const { POST } = await import("../route");
    const res = await POST(request({ repositoryFullName: "acme/widgets", environmentId: "env_1" }));
    expect(res.status).toBe(200);
    expect(mocks.dispatchWorkflow).toHaveBeenCalled();
  });

  it("fails closed when a configured branch policy does not match", async () => {
    mocks.findEnvironment.mockResolvedValue({ id: "env_1", organizationId: "org-1" });
    mocks.findTarget.mockResolvedValue(target);
    mocks.resolveTenantScopedToken.mockResolvedValue({ ok: true, token: "installation-token" });
    mocks.findRepositories.mockResolvedValue([{ id: "repo_1", organizationId: "org-1", provider: "github", remoteOwner: "acme", remoteName: "widgets" }]);
    mocks.findBranchPolicies.mockResolvedValue([{ id: "policy_1", branchPattern: "release/*", requireReleaseTag: false, requireCodeowners: false, requirePrLink: false, requireChangeTicket: false, priority: 100 }]);

    const { POST } = await import("../route");
    const res = await POST(request({ repositoryFullName: "acme/widgets", environmentId: "env_1", sourceRef: "main", sourceKind: "branch" }));
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ ok: false, error: "branch_policy_no_matching_ref" });
    expect(mocks.dispatchWorkflow).not.toHaveBeenCalled();
  });

  it("502s and skips the audit when GitHub rejects the dispatch", async () => {
    mocks.findEnvironment.mockResolvedValue({ id: "env_1", organizationId: "org-1" });
    mocks.findTarget.mockResolvedValue(target);
    mocks.resolveTenantScopedToken.mockResolvedValue({ ok: true, token: "installation-token" });
    mocks.dispatchWorkflow.mockResolvedValue({ ok: false, error: "workflow_dispatch_failed: github_404" });

    const { POST } = await import("../route");
    const res = await POST(request({ repositoryFullName: "acme/widgets", environmentId: "env_1" }));
    expect(res.status).toBe(502);
    expect(mocks.recordAudit).not.toHaveBeenCalled();
    expect(mocks.releaseDeploymentDispatch).toHaveBeenCalledWith(expect.anything(), "org-1", "exec-1");
  });

  it.each(["workflow_dispatch_failed: fetch failed", "workflow_dispatch_failed: github_503: unavailable"])("retains the reservation when dispatch outcome is uncertain: %s", async (error) => {
    mocks.findEnvironment.mockResolvedValue({ id: "env_1", organizationId: "org-1" });
    mocks.findTarget.mockResolvedValue(target);
    mocks.resolveTenantScopedToken.mockResolvedValue({ ok: true, token: "installation-token" });
    mocks.dispatchWorkflow.mockResolvedValue({ ok: false, error });
    const { POST } = await import("../route");
    const res = await POST(request({ repositoryFullName: "acme/widgets", environmentId: "env_1" }));
    expect(res.status).toBe(502);
    expect(await res.json()).toMatchObject({ ok: false, error: "deployment_outcome_unknown" });
    expect(mocks.releaseDeploymentDispatch).not.toHaveBeenCalled();
  });

  it("blocks before workflow dispatch when a deployment claim cannot be reserved", async () => {
    mocks.findEnvironment.mockResolvedValue({ id: "env_1", organizationId: "org-1" });
    mocks.findTarget.mockResolvedValue(target);
    mocks.resolveTenantScopedToken.mockResolvedValue({ ok: true, token: "installation-token" });
    mocks.reserveDeploymentDispatch.mockResolvedValue({ ok: false, error: "deployment_quota_unavailable" });

    const { POST } = await import("../route");
    const res = await POST(request({ repositoryFullName: "acme/widgets", environmentId: "env_1" }));
    expect(res.status).toBe(503);
    await expect(res.json()).resolves.toMatchObject({ error: "deployment_quota_unavailable" });
    expect(mocks.dispatchWorkflow).not.toHaveBeenCalled();
  });

  it("allows only an authorized admin to request a production bypass", async () => {
    mocks.findEnvironment.mockResolvedValue({ id: "env_1", organizationId: "org-1", tier: "prod" });
    const { POST } = await import("../route");
    const res = await POST(request({
      repositoryFullName: "acme/widgets",
      environmentId: "env_1",
      emergencyBypass: true,
      bypassReason: "Customer incident requires an immediate recovery deployment.",
    }));
    expect(res.status).toBe(403);
    await expect(res.json()).resolves.toMatchObject({ error: "production_bypass_forbidden" });
    expect(mocks.dispatchWorkflow).not.toHaveBeenCalled();
  });

  it("needs a second owner or admin to agree to an emergency bypass, and spends that agreement once", async () => {
    mocks.resolveRequestDesktopSession.mockResolvedValue(adminSession);
    mocks.findEnvironment.mockResolvedValue({ id: "env_1", organizationId: "org-1", tier: "prod" });
    mocks.findTarget.mockResolvedValue(target);
    mocks.resolveTenantScopedToken.mockResolvedValue({ ok: true, token: "installation-token" });
    mocks.dispatchWorkflow.mockResolvedValue({ ok: true, data: { workflowRunId: "1", htmlUrl: "https://github.com/acme/widgets/actions/runs/1" } });
    mocks.members.mockResolvedValue([{ userId: "user-1", role: "admin" }, { userId: "user-2", role: "owner" }]);
    const body = { repositoryFullName: "acme/widgets", environmentId: "env_1", emergencyBypass: true, bypassReason: "Customer incident requires an immediate recovery deployment." };
    const { POST } = await import("../route");
    const refused = await POST(request(body));
    expect(refused.status).toBe(409);
    expect(await refused.json()).toMatchObject({ error: "bypass_second_person_required" });
    expect(mocks.dispatchWorkflow).not.toHaveBeenCalled();
    // The requester's own "agreement" doesn't count.
    mocks.bypassRequests.mockResolvedValueOnce([{ id: "b1", approvals: [{ userId: "user-1", at: new Date().toISOString() }] }]);
    expect((await POST(request(body))).status).toBe(409);
    mocks.bypassRequests.mockResolvedValueOnce([{ id: "b2", approvals: [{ userId: "user-2", at: new Date().toISOString() }] }]);
    const ok = await POST(request(body));
    expect(ok.status).toBe(200);
    expect(mocks.approvalClaim).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ id: "b2", status: "approved" }) }));
    expect(mocks.recordAudit).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ kind: "release.production_bypass_authorized", summary: expect.stringContaining("second owner or admin") }));
  });

  it("fails closed when a production bypass cannot be durably audited", async () => {
    mocks.resolveRequestDesktopSession.mockResolvedValue(adminSession);
    mocks.findEnvironment.mockResolvedValue({ id: "env_1", organizationId: "org-1", tier: "prod" });
    mocks.findTarget.mockResolvedValue(target);
    mocks.resolveTenantScopedToken.mockResolvedValue({ ok: true, token: "installation-token" });
    mocks.recordAudit.mockResolvedValueOnce(false);

    const { POST } = await import("../route");
    const res = await POST(request({
      repositoryFullName: "acme/widgets",
      environmentId: "env_1",
      emergencyBypass: true,
      bypassReason: "Customer incident requires an immediate recovery deployment.",
    }));
    expect(res.status).toBe(503);
    await expect(res.json()).resolves.toMatchObject({ error: "production_bypass_audit_unavailable" });
    expect(mocks.dispatchWorkflow).not.toHaveBeenCalled();
  });
  it.each(["enrolled", "unavailable"])("refuses %s governance before credentials or reservation, including emergency policy bypass", async state => {
    mocks.resolveRequestDesktopSession.mockResolvedValue(adminSession);
    mocks.findEnvironment.mockResolvedValue({id:"env_1",organizationId:"org-1",tier:"prod"});
    mocks.findTarget.mockResolvedValue(target);
    if(state === "enrolled") mocks.enrollment.mockResolvedValue([{id:"governance_active_org",organizationId:"org-1",workflowKind:"governance_baseline_active_v1"}]);
    else mocks.enrollment.mockRejectedValue(Error("private storage detail"));
    const {POST}=await import("../route");
    const response=await POST(request({repositoryFullName:"acme/widgets",environmentId:"env_1",emergencyBypass:true,bypassReason:"Emergency policy exception cannot bypass governance"}));
    expect(response.status).toBe(409);
    expect(await response.text()).toContain("governance_execution_coverage_unavailable");
    expect(mocks.resolveTenantScopedToken).not.toHaveBeenCalled();
    expect(mocks.reserveDeploymentDispatch).not.toHaveBeenCalled();
    expect(mocks.dispatchWorkflow).not.toHaveBeenCalled();
  });

  it("rechecks after reservation and releases only a definite pre-dispatch refusal", async()=>{
    mocks.findEnvironment.mockResolvedValue({id:"env_1",organizationId:"org-1"});
    mocks.findTarget.mockResolvedValue(target);
    mocks.resolveTenantScopedToken.mockResolvedValue({ok:true,token:"fixture"});

    mocks.dispatchWorkflow.mockImplementationOnce(async input=>{
      mocks.enrollment.mockResolvedValue([{id:"governance_active_org",organizationId:"org-1",workflowKind:"governance_baseline_active_v1"}]);
      try { await input.beforeWrite(); throw Error("test must refuse before provider dispatch"); }
      catch(error) { expect(String(error)).toContain("governance_execution_coverage_unavailable"); return {ok:false,error:"workflow_dispatch_failed: github_write_authority_unavailable"}; }
    });
    const {POST}=await import("../route");
    const response=await POST(request({repositoryFullName:"acme/widgets",environmentId:"env_1"}));
    expect(response.status).toBe(502);
    expect(mocks.enrollment).toHaveBeenCalled();
    expect(mocks.releaseDeploymentDispatch).toHaveBeenCalledWith(expect.anything(),"org-1","exec-1");
    expect(mocks.settleDeploymentDispatch).not.toHaveBeenCalled();
  });

  it('binds deployment token issuance to the captured installation',async()=>{
    mocks.findEnvironment.mockResolvedValue({id:'env_1',organizationId:'org-1'});mocks.findTarget.mockResolvedValue(target);mocks.resolveTenantScopedToken.mockResolvedValue({ok:true,token:'fixture'});mocks.dispatchWorkflow.mockResolvedValue({ok:true,data:{workflowRunId:'123'}});
    const {POST}=await import('../route');expect((await POST(request({repositoryFullName:'acme/widgets',environmentId:'env_1'}))).status).toBe(200);
    expect(mocks.resolveTenantScopedToken).toHaveBeenCalledWith('org-1',{owner:'acme',repo:'widgets'},expect.objectContaining({id:'connection',githubInstallationId:'123',signal:expect.any(AbortSignal)}),expect.any(Object));
  });
  it.each([false,true])('rechecks current deployment and emergency rights after reservation (bypass=%s)',async emergency=>{
    mocks.resolveRequestDesktopSession.mockResolvedValue(emergency?adminSession:session);
    mocks.findEnvironment.mockResolvedValue({id:'env_1',organizationId:'org-1',tier:emergency?'prod':'dev'});mocks.findTarget.mockResolvedValue(target);mocks.resolveTenantScopedToken.mockResolvedValue({ok:true,token:'fixture'});
    mocks.reserveDeploymentDispatch.mockImplementationOnce(async()=>{mocks.resolveRequestDesktopSession.mockResolvedValue({...session,capabilities:emergency?['deploy:execute']:['github:write']});return{ok:true,reused:false,reservation:{id:'exec-1'},planId:'free',used:0,limit:10}});
    mocks.dispatchWorkflow.mockImplementationOnce(async input=>{try{await input.beforeWrite();return{ok:true,data:{workflowRunId:'123'}}}catch{return{ok:false,error:'workflow_dispatch_failed: github_write_authority_unavailable'}}});
    const {POST}=await import('../route');const res=await POST(request({repositoryFullName:'acme/widgets',environmentId:'env_1',emergencyBypass:emergency,bypassReason:'A legitimate incident still needs current deployment authority.'}));
    expect(res.status).toBe(502);expect(mocks.releaseDeploymentDispatch).toHaveBeenCalledWith(expect.anything(),'org-1','exec-1');expect(mocks.settleDeploymentDispatch).not.toHaveBeenCalled();
  });

  it.each(['revoked_before_send','lost_response_after_send'])('uses the actual transport and preserves reservation semantics for %s',async state=>{
    mocks.findEnvironment.mockResolvedValue({id:'env_1',organizationId:'org-1',tier:'dev'});mocks.findTarget.mockResolvedValue(target);mocks.resolveTenantScopedToken.mockResolvedValue({ok:true,token:'synthetic-fixture-token'});
    mocks.reserveDeploymentDispatch.mockImplementationOnce(async()=>{if(state==='revoked_before_send')mocks.resolveRequestDesktopSession.mockResolvedValue(null);return{ok:true,reused:false,reservation:{id:'exec-1'},planId:'free',used:0,limit:10}});
    const actual=await vi.importActual<typeof import('@/lib/connectors/github/githubWriteClient')>('@/lib/connectors/github/githubWriteClient');
    mocks.dispatchWorkflow.mockImplementationOnce(actual.dispatchWorkflow);
    const provider=vi.fn(async(_url:unknown,_init:unknown)=>{throw Error('synthetic lost provider response')});vi.stubGlobal('fetch',provider);
    try{
      const {POST}=await import('../route');const res=await POST(request({repositoryFullName:'acme/widgets',environmentId:'env_1'}));expect(res.status).toBe(502);
      if(state==='revoked_before_send'){expect(provider).not.toHaveBeenCalled();expect(mocks.releaseDeploymentDispatch).toHaveBeenCalledWith(expect.anything(),'org-1','exec-1')}
      else{expect(provider).toHaveBeenCalledOnce();expect(provider.mock.calls[0]?.[1]).toMatchObject({method:'POST'});expect(mocks.releaseDeploymentDispatch).not.toHaveBeenCalled();expect(await res.json()).toMatchObject({error:'deployment_outcome_unknown'})}
      expect(mocks.settleDeploymentDispatch).not.toHaveBeenCalled();
    }finally{vi.unstubAllGlobals()}
  });

});
