import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const COMMIT_OLD = "a".repeat(40);
const COMMIT_NEW = "b".repeat(40);
const DIGEST_OLD = `sha256:${"1".repeat(64)}`;
const DIGEST_NEW = `sha256:${"2".repeat(64)}`;

const m = vi.hoisted(() => ({
  resolveVariables: vi.fn(async (): Promise<unknown> => []),
  configSnapshot: vi.fn(async (): Promise<unknown> => ({ recorded: true })),
  blockedRelease: vi.fn(async (): Promise<unknown> => null),
  session: vi.fn(),
  findExecution: vi.fn(),
  findLatest: vi.fn(),
  findUnsettled: vi.fn(async (..._a: unknown[]): Promise<Array<{ id: string }>> => []),
  observe: vi.fn(async (..._a: unknown[]): Promise<unknown> => ({ ok: true })),
  updateExecution: vi.fn(async () => ({ count: 1 })),
  environment: vi.fn(),
  serviceTarget: vi.fn(async (): Promise<unknown> => null),
  workflowTarget: vi.fn(async (): Promise<unknown> => null),
  installation: vi.fn(async (): Promise<unknown> => ({ id: "inst" })),
  guard: vi.fn(async () => undefined),
  resolveToken: vi.fn(async (): Promise<unknown> => ({ ok: true, token: "tok" })),
  resolveGitReference: vi.fn(async (): Promise<unknown> => ({ ok: true, data: { commitSha: "c".repeat(40) } })),
  dispatchWorkflow: vi.fn(async (..._a: unknown[]): Promise<unknown> => ({ ok: true, data: { workflowRunId: "77", htmlUrl: "https://github.com/acme/widgets/actions/runs/77" } })),
  verifyWorkflow: vi.fn(async (..._a: unknown[]): Promise<unknown> => ({ ok: true })),
  workflowFile: vi.fn(async (..._a: unknown[]): Promise<unknown> => "present"),
  required: vi.fn(async (): Promise<number> => 0),
  findApproval: vi.fn(async (..._a: unknown[]): Promise<unknown> => null),
  markUsed: vi.fn(async () => true),
  releaseClaim: vi.fn(async () => undefined),
  reserve: vi.fn(),
  release: vi.fn(async () => true),
  settle: vi.fn(async () => true),
  audit: vi.fn(async (..._a: unknown[]) => true),
  webhook: vi.fn(async (..._a: unknown[]) => ({})),
}));

vi.mock("@/lib/deployLanes/laneStore", () => ({ enterLaneForV19Deploy: async () => ({ ok: true, claimId: null }), attachLaneExecution: async () => undefined, abandonLaneClaim: async () => undefined }));
vi.mock("@/lib/desktop/resolveRequestDesktopSession", () => ({ resolveRequestDesktopSession: m.session }));
vi.mock("@/lib/desktop/currentGithubWriteAuthority", () => ({
  createCurrentGithubWriteGuard: () => Object.assign(m.guard, { resolveToken: m.resolveToken }),
}));
const scope = vi.hoisted(() => ({ refusal: vi.fn(async (..._a: unknown[]): Promise<null | { status: 403 | 503; error: string; message: string }> => null) }));
vi.mock("@/lib/iam/environmentScopeServer", () => ({ environmentScopeRefusal: scope.refusal }));
vi.mock("@/lib/db", () => ({
  prisma: {
    blockedRelease: { findUnique: m.blockedRelease },
    deploymentExecution: { findUnique: m.findExecution, findFirst: m.findLatest, findMany: m.findUnsettled, updateMany: m.updateExecution },
    environment: { findUnique: m.environment },
    serviceDeploymentTarget: { findUnique: m.serviceTarget },
    workflowDeploymentTarget: { findUnique: m.workflowTarget },
    gitHubInstallation: { findFirst: m.installation },
  },
}));
vi.mock("@/lib/connectors/github/githubWriteClient", () => ({ dispatchWorkflow: m.dispatchWorkflow, resolveGitReference: m.resolveGitReference }));
vi.mock("@/lib/releaseops/imageWorkflowVerification", () => ({ verifyImageWorkflowAtCommit: m.verifyWorkflow, workflowFileAtCommit: m.workflowFile }));
vi.mock("@/lib/releaseops/deployApprovals", () => ({ requiredApprovalsFor: m.required, findUsableApproval: m.findApproval, markApprovalUsed: m.markUsed, releaseApprovalClaim: m.releaseClaim }));
vi.mock("@/lib/billing/deploymentDispatchReservation", () => ({ reserveDeploymentDispatch: m.reserve, releaseDeploymentDispatch: m.release, settleDeploymentDispatch: m.settle }));
vi.mock("@/lib/releaseops/deploymentConfigSnapshot", async (orig) => ({ ...(await orig<typeof import("@/lib/releaseops/deploymentConfigSnapshot")>()), recordDeploymentConfigSnapshot: m.configSnapshot, resolveDeploymentVariables: m.resolveVariables }));
vi.mock("@/lib/releaseops/auditEventResponder", () => ({ appendAuditEvent: m.audit }));
vi.mock("@/lib/webhooks/dispatchWebhookEvent", () => ({ dispatchWebhookEvent: m.webhook }));
vi.mock("@/lib/releaseops/observeDeploymentExecution", () => ({ observeDeploymentExecution: m.observe }));

const session = { id: "s", userId: "user-1", organizationId: "org-1", credentialKind: "desktop_session", capabilities: ["deploy:execute"] };
const base = { organizationId: "org-1", environmentId: "env_1", repositoryFullName: "acme/widgets", sourceRef: "main", sourceKind: "branch", status: "completed", conclusion: "success" };
const old = { ...base, id: "exec-old", deployMode: "workflow", sourceCommitSha: COMMIT_OLD, artifactDigest: DIGEST_OLD };
const workflowTarget = { organizationId: "org-1", workflowFile: "deploy.yml" };
const imageTarget = { organizationId: "org-1", roleArn: "arn:aws:iam::123456789012:role/d", region: "us-east-2", ecsCluster: "c", ecsService: "s", containerName: "web", imageRepository: "123456789012.dkr.ecr.us-east-2.amazonaws.com/web" };

function req(body: object, key = "rollback-key-1") {
  return new NextRequest("https://visionxixlabs.com/api/desktop/environments/rollback", { method: "POST", headers: { "content-type": "application/json", "idempotency-key": key }, body: JSON.stringify(body) });
}
async function post(body: object = { executionId: "exec-old" }) {
  const { POST } = await import("../route");
  const res = await POST(req(body));
  return { status: res.status, json: await res.json() };
}

describe("POST /api/desktop/environments/rollback", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    m.session.mockResolvedValue(session);
    m.findExecution.mockResolvedValue(old);
    m.findLatest.mockResolvedValue({ id: "exec-new", sourceCommitSha: COMMIT_NEW, artifactDigest: DIGEST_NEW });
    m.environment.mockResolvedValue({ id: "env_1", organizationId: "org-1", slug: "production", tier: "prod" });
    m.workflowTarget.mockResolvedValue(workflowTarget);
    m.serviceTarget.mockResolvedValue(null);
    m.required.mockResolvedValue(0);
    m.reserve.mockResolvedValue({ ok: true, reused: false, reservation: { id: "exec-rb", organizationId: "org-1", environmentId: "env_1", repositoryFullName: "acme/widgets", status: "reserved", createdAt: new Date(), updatedAt: new Date() } });
  });

  it("redeploys the earlier commit and the same signed digest through the workflow target", async () => {
    const { status, json } = await post();
    expect(status).toBe(200);
    expect(json.data).toMatchObject({ rollback: true, rolledBackTo: "exec-old", replaced: "exec-new" });
    expect(m.dispatchWorkflow).toHaveBeenCalledTimes(1);
    const call = m.dispatchWorkflow.mock.calls[0][0] as { ref: string; workflowFile: string; inputs: Record<string, string> };
    expect(call.ref).toBe("main");
    expect(call.workflowFile).toBe("deploy.yml");
    expect(call.inputs).toEqual({ environment: "production", commit: COMMIT_OLD, digest: DIGEST_OLD, v19_execution: "exec-rb" });
    expect(m.reserve.mock.calls[0][1]).toMatchObject({ sourceCommitSha: COMMIT_OLD, promotedFromExecutionId: null });
    expect(m.updateExecution).toHaveBeenCalledWith(expect.objectContaining({ data: { deployMode: "workflow", artifactDigest: DIGEST_OLD } }));
    expect(m.updateExecution).toHaveBeenCalledWith(expect.objectContaining({ data: { rollbackOfExecutionId: "exec-old", dispatchCommitSha: "c".repeat(40) } }));
    expect(m.updateExecution.mock.invocationCallOrder[0]).toBeLessThan(m.dispatchWorkflow.mock.invocationCallOrder[0]);
    expect(m.audit.mock.calls[0][1]).toMatchObject({ kind: "release.rollback_triggered" });
    expect(m.webhook.mock.calls[0][0]).toMatchObject({ eventKind: "deployment.rolled_back" });
  });

  it("pins the exact image for an image target and verifies the template at the branch head", async () => {
    m.findExecution.mockResolvedValue({ ...old, deployMode: "image" });
    m.workflowTarget.mockResolvedValue(null);
    m.serviceTarget.mockResolvedValue(imageTarget);
    const { status } = await post();
    expect(status).toBe(200);
    expect(m.verifyWorkflow).toHaveBeenCalledWith(expect.objectContaining({ commitSha: "c".repeat(40) }));
    const call = m.dispatchWorkflow.mock.calls[0][0] as { inputs: Record<string, string> };
    expect(call.inputs.image).toBe(`${imageTarget.imageRepository}@${DIGEST_OLD}`);
  });

  it.each([
    ["a failed deployment", { conclusion: "failure" }, "rollback_target_not_successful"],
    ["a restart that never pinned bytes", { deployMode: "restart" }, "rollback_target_not_pinned"],
    ["an image deploy without a digest", { deployMode: "image", artifactDigest: null }, "rollback_target_not_pinned"],
    ["a malformed commit", { sourceCommitSha: "main" }, "rollback_target_not_pinned"],
  ])("refuses %s", async (_label, patch, error) => {
    m.findExecution.mockResolvedValue({ ...old, ...patch });
    const { status, json } = await post();
    expect(status).toBe(409);
    expect(json.error).toBe(error);
    expect(m.dispatchWorkflow).not.toHaveBeenCalled();
  });

  it("refuses another workspace's deployment as not found", async () => {
    m.findExecution.mockResolvedValue({ ...old, organizationId: "org-2" });
    const { status, json } = await post();
    expect(status).toBe(404);
    expect(json.error).toBe("rollback_target_not_found");
  });

  it("with workflow-variables:on, restores the variables the chosen deployment ran with", async () => {
    m.environment.mockResolvedValue({ id: "env_1", organizationId: "org-1", slug: "production", tier: "prod", tags: ["workflow-variables:on"] });
    m.findExecution.mockResolvedValue({ ...old, configSnapshot: [["API_URL", "https://old.example"], ["FLAG", "off"]] });
    const { status } = await post();
    expect(status).toBe(200);
    const call = m.dispatchWorkflow.mock.calls[0][0] as { inputs: Record<string, string> };
    expect(JSON.parse(call.inputs.v19_variables)).toEqual({ API_URL: "https://old.example", FLAG: "off" });
    expect(m.resolveVariables).not.toHaveBeenCalled();
    expect(m.configSnapshot).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ resolved: [expect.objectContaining({ key: "API_URL", value: "https://old.example" }), expect.objectContaining({ key: "FLAG", value: "off" })] }));
    // No recorded snapshot: today's variables are passed instead.
    m.findExecution.mockResolvedValue(old);
    m.resolveVariables.mockResolvedValueOnce([{ key: "API_URL", value: "https://new.example", source: "environment" }]);
    m.dispatchWorkflow.mockClear();
    await post();
    expect(JSON.parse((m.dispatchWorkflow.mock.calls[0][0] as { inputs: Record<string, string> }).inputs.v19_variables)).toEqual({ API_URL: "https://new.example" });
  });

  it("refuses to roll back in an environment the person's custom role doesn't cover", async () => {
    scope.refusal.mockResolvedValueOnce({ status: 403, error: "environment_outside_role", message: "Your role doesn't cover this environment." });
    const { status, json } = await post();
    expect(status).toBe(403);
    expect(json.error).toBe("environment_outside_role");
    expect(m.dispatchWorkflow).not.toHaveBeenCalled();
  });

  it("refuses to roll back to a commit that has since been blocked", async () => {
    m.blockedRelease.mockResolvedValueOnce({ reason: "Leaks session tokens (SEC-88)", createdAt: new Date(), unblockedAt: null });
    const { status, json } = await post();
    expect(status).toBe(409);
    expect(json.error).toBe("release_blocked");
    expect(m.dispatchWorkflow).not.toHaveBeenCalled();
  });

  it("refuses when the chosen deployment is what is already running", async () => {
    m.findLatest.mockResolvedValue({ id: "exec-old", sourceCommitSha: COMMIT_OLD, artifactDigest: DIGEST_OLD });
    expect((await post()).json.error).toBe("rollback_target_is_current");
    m.findLatest.mockResolvedValue({ id: "exec-newer-same-bytes", sourceCommitSha: COMMIT_OLD, artifactDigest: DIGEST_OLD });
    expect((await post()).json.error).toBe("rollback_target_is_current");
    expect(m.dispatchWorkflow).not.toHaveBeenCalled();
  });

  it("round 19: after a failed deployment, redeploys the last good release (it isn't 'current' any more)", async () => {
    m.findLatest.mockImplementation(async (args: { where: { conclusion?: string } }) => args.where.conclusion === "success"
      ? { id: "exec-old", sourceCommitSha: COMMIT_OLD, artifactDigest: DIGEST_OLD }
      : { id: "exec-failed", conclusion: "failure" });
    const { json } = await post();
    expect(json.error).not.toBe("rollback_target_is_current");
  });

  it("records the outcome of newer unfinished deployments before deciding what is running", async () => {
    m.findUnsettled.mockResolvedValueOnce([{ id: "exec-newer-unobserved" }]);
    m.findLatest.mockResolvedValue({ id: "exec-old", sourceCommitSha: COMMIT_OLD, artifactDigest: DIGEST_OLD });
    await post();
    expect(m.observe).toHaveBeenCalledWith(expect.objectContaining({ id: "exec-newer-unobserved" }));
  });

  it("fails closed with 503 when the deployment history can't be read", async () => {
    m.findLatest.mockRejectedValue(new Error("db down"));
    const { status, json } = await post();
    expect(status).toBe(503);
    expect(json.error).toBe("deployments_unavailable");
  });

  it("never falls back to another target type when the matching target is gone", async () => {
    m.workflowTarget.mockResolvedValue(null);
    m.serviceTarget.mockResolvedValue(imageTarget);
    const { status, json } = await post();
    expect(status).toBe(409);
    expect(json.error).toBe("deployment_target_not_configured");
    expect(m.serviceTarget).not.toHaveBeenCalled();
  });

  it("keeps two-person control: requires an approval for exactly the restored commit", async () => {
    m.required.mockResolvedValue(2);
    m.findApproval.mockResolvedValue(null);
    const refused = await post();
    expect(refused.status).toBe(409);
    expect(refused.json).toMatchObject({ error: "deploy_approval_required", commitSha: COMMIT_OLD, requiredApprovals: 2 });
    expect(m.findApproval).toHaveBeenCalledWith(expect.objectContaining({ commitSha: COMMIT_OLD, deployerUserId: "user-1", requiredApprovals: 2 }));
    expect(m.reserve).not.toHaveBeenCalled();

    m.findApproval.mockResolvedValue({ id: "appr-1" });
    expect((await post()).status).toBe(200);
    expect(m.markUsed).toHaveBeenCalledWith("appr-1", "exec-rb");
  });

  it("releases the reservation and the approval when the provider definitely rejects the dispatch", async () => {
    m.required.mockResolvedValue(1);
    m.findApproval.mockResolvedValue({ id: "appr-1" });
    m.dispatchWorkflow.mockResolvedValueOnce({ ok: false, error: "workflow_dispatch_failed: github_422" });
    const { status, json } = await post();
    expect(status).toBe(502);
    expect(json.error).toBe("dispatch_failed");
    expect(m.release).toHaveBeenCalled();
    expect(m.releaseClaim).toHaveBeenCalledWith("appr-1", "exec-rb");
  });

  it("keeps the reservation and approval claim when the dispatch outcome is unknown", async () => {
    m.required.mockResolvedValue(1);
    m.findApproval.mockResolvedValue({ id: "appr-1" });
    m.dispatchWorkflow.mockResolvedValueOnce({ ok: false, error: "workflow_dispatch_failed: github_502" });
    const { status, json } = await post();
    expect(status).toBe(502);
    expect(json.error).toBe("deployment_outcome_unknown");
    expect(m.release).not.toHaveBeenCalled();
    expect(m.releaseClaim).not.toHaveBeenCalled();
  });

  it("never dispatches when it can't record the rollback first", async () => {
    m.updateExecution.mockRejectedValueOnce(new Error("db down"));
    const { status, json } = await post();
    expect(status).toBe(503);
    expect(json.error).toBe("deployments_unavailable");
    expect(m.release).toHaveBeenCalled();
    expect(m.dispatchWorkflow).not.toHaveBeenCalled();
  });

  it("refuses when the workflow no longer exists at the branch head", async () => {
    m.workflowFile.mockResolvedValueOnce("missing");
    const { status, json } = await post();
    expect(status).toBe(409);
    expect(json.error).toBe("workflow_file_missing");
    expect(m.reserve).not.toHaveBeenCalled();
  });

  it("requires a session, an execution id and an idempotency key", async () => {
    m.session.mockResolvedValueOnce(null);
    expect((await post()).status).toBe(401);
    expect((await post({})).json.error).toBe("invalid_payload");
    const { POST } = await import("../route");
    const res = await POST(req({ executionId: "exec-old" }, "short"));
    expect((await res.json()).error).toBe("idempotency_key_required");
  });
});
