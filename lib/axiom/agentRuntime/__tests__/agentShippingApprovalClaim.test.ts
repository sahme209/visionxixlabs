import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  deploy: vi.fn(),
  markUsed: vi.fn(),
  release: vi.fn(),
  bind: vi.fn(),
  usable: vi.fn(),
  required: vi.fn(),
  execution: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => ({
  prisma: {
    hostingApp: { findFirst: async () => ({ id: "app_1", name: "Shop", repositoryFullName: "acme/shop" }) },
    environment: { findFirst: async () => ({ id: "env_prod", name: "Production", tier: "prod", tags: [], changeWindowRuleJson: null }) },
    hostingTarget: { findFirst: async () => ({ id: "tgt_1", domains: ["shop.example.com"] }) },
    deploymentExecution: { findFirst: (args: unknown) => m.execution(args) },
    auditEvent: { create: async () => ({}) },
  },
}));
vi.mock("@/lib/releaseops/auditEventResponder", () => ({ appendAuditEvent: async () => ({ ok: true }) }));
vi.mock("@/lib/hosting/hostingApps", () => ({ hostingOverview: async () => ({}) }));
vi.mock("@/lib/hosting/appDeploy", () => ({ governedAppDeploy: (i: unknown) => m.deploy(i), deployOutcome: async (r: unknown) => r }));
vi.mock("@/lib/releaseops/deployApprovals", () => ({
  approvalRequestStatus: async () => "waiting",
  bindApprovalClaim: (id: string, executionId: string) => m.bind(id, executionId),
  findUsableApproval: () => m.usable(),
  markApprovalUsed: (id: string, executionId: string | null) => m.markUsed(id, executionId),
  releaseUnboundApprovalClaim: (id: string) => m.release(id),
  requiredApprovalsFor: async () => 1,
}));
vi.mock("@/lib/releaseops/deployRisk", () => ({ deployApprovalsRequired: () => m.required() }));
vi.mock("@/lib/releaseops/requestDeployApproval", () => ({ requestApprovalFor: async () => ({ ok: true, id: "req_new" }) }));
vi.mock("@/lib/connectors/github/resolveTenantScopedToken", () => ({
  parseRepositoryFullName: (s: string) => { const [owner, repo] = s.split("/"); return owner && repo ? { owner, repo } : null; },
  resolveTenantScopedToken: async () => ({ ok: true, token: "t" }),
}));
vi.mock("@/lib/connectors/github/githubWriteClient", () => ({
  resolveGitReference: async () => ({ ok: true, data: { commitSha: "a".repeat(40) } }),
  getCommitCiStatus: async () => ({ ok: true, data: { state: "success" } }),
  getPullRequestForMerge: async () => ({ ok: false, error: "unused" }),
  mergePullRequest: async () => ({ ok: false, error: "unused" }),
}));
vi.mock("@/lib/governance/intelligence/enrollmentMetadata", () => ({ assertNoGovernanceEnrollmentForMutation: async () => undefined }));

import { deployHostingAppForAgent } from "@/lib/axiom/agentRuntime/agentShipping";

const args = { appId: "app_1", environmentId: "env_prod", ref: "main" };
const run = () => deployHostingAppForAgent({ organizationId: "org_1", userId: "user_1", args, operationId: "agent_deploy_op1" });

beforeEach(() => {
  for (const fn of Object.values(m)) fn.mockReset();
  m.required.mockResolvedValue({ required: 0 });
  m.usable.mockResolvedValue({ id: "apr_1" });
  m.markUsed.mockResolvedValue(true);
  m.release.mockResolvedValue(undefined);
  m.bind.mockResolvedValue(undefined);
});

describe("Agent deploy: the approval it claimed itself", () => {
  it("records which deployment used it when the deploy starts", async () => {
    m.deploy.mockResolvedValue({ status: 200, ok: true, error: null, executionId: "exe_1", approvalRequired: false });
    const result = await run();
    expect(result.ok).toBe(true);
    expect(m.markUsed).toHaveBeenCalledWith("apr_1", null);
    expect(m.bind).toHaveBeenCalledWith("apr_1", "exe_1");
    expect(m.release).not.toHaveBeenCalled();
  });

  it("gives it back when the deploy is refused before anything was reserved", async () => {
    m.deploy.mockResolvedValue({ status: 409, ok: false, error: "deploy_frozen", executionId: null, approvalRequired: false });
    m.execution.mockResolvedValue(null);
    const result = await run();
    expect(result).toEqual({ ok: false, error: "deploy_frozen" });
    expect(m.execution).toHaveBeenCalledWith(expect.objectContaining({ where: { organizationId: "org_1", idempotencyKey: "agent_deploy_op1" } }));
    expect(m.release).toHaveBeenCalledWith("apr_1");
    expect(m.bind).not.toHaveBeenCalled();
  });

  it("gives it back when the governed deploy throws before reserving", async () => {
    m.deploy.mockRejectedValue(new Error("aborted"));
    m.execution.mockResolvedValue(null);
    const result = await run();
    expect(result).toEqual({ ok: false, error: "deploy_unavailable" });
    expect(m.release).toHaveBeenCalledWith("apr_1");
  });

  it("keeps it used, bound to the deployment, when a reservation exists", async () => {
    m.deploy.mockResolvedValue({ status: 503, ok: false, error: "dispatch_failed", executionId: null, approvalRequired: false });
    m.execution.mockResolvedValue({ id: "exe_9" });
    await run();
    expect(m.release).not.toHaveBeenCalled();
    expect(m.bind).toHaveBeenCalledWith("apr_1", "exe_9");
  });

  it("keeps it used when it can't tell whether the deploy reserved anything", async () => {
    m.deploy.mockResolvedValue({ status: 503, ok: false, error: "deployments_unavailable", executionId: null, approvalRequired: false });
    m.execution.mockRejectedValue(new Error("db down"));
    await run();
    expect(m.release).not.toHaveBeenCalled();
    expect(m.bind).not.toHaveBeenCalled();
  });

  it("touches no approval when the environment's own rule claims it", async () => {
    m.required.mockResolvedValue({ required: 2 });
    m.deploy.mockResolvedValue({ status: 409, ok: false, error: "deploy_frozen", executionId: null, approvalRequired: false });
    await run();
    expect(m.markUsed).not.toHaveBeenCalled();
    expect(m.release).not.toHaveBeenCalled();
    expect(m.execution).not.toHaveBeenCalled();
  });
});
