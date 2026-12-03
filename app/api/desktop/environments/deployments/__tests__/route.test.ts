import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({
  session: vi.fn(async (): Promise<unknown> => ({ organizationId: "org-1", userId: "u1" })),
  findMany: vi.fn(async (): Promise<unknown[]> => []),
}));
vi.mock("@/lib/desktop/resolveRequestDesktopSession", () => ({ resolveRequestDesktopSession: mocks.session }));
vi.mock("@/lib/releaseops/observeDeploymentExecution", () => ({ observeDeploymentExecution: vi.fn(async () => null) }));
vi.mock("@/lib/db", () => ({ prisma: { deploymentExecution: { findMany: mocks.findMany } } }));

const row = { id: "x1", organizationId: "org-1", idempotencyKey: null, environmentId: "env_1", repositoryFullName: "acme/web", sourceRef: "main", sourceKind: "branch", sourceCommitSha: "a".repeat(40), branchPolicyId: null, promotedFromExecutionId: null, pullRequestUrl: null, workflowRunId: null, workflowUrl: null, source: "desktop", triggeredByUserId: "u1", status: "completed", conclusion: "success", rollbackStatus: "none", lastObservedAt: null, completedAt: null, createdAt: new Date(), updatedAt: new Date(), releaseRequestId: "req_1" };

describe("GET /api/desktop/environments/deployments", () => {
  beforeEach(() => { vi.clearAllMocks(); });
  it("lists the deploys that carried out one release request, inside the workspace", async () => {
    mocks.findMany.mockResolvedValueOnce([row]);
    const { GET } = await import("../route");
    const res = await GET(new NextRequest("https://v19.test/api/desktop/environments/deployments?releaseRequestId=req_1"));
    expect(mocks.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { organizationId: "org-1", releaseRequestId: "req_1" } }));
    expect((await res.json()).data.executions[0]).toMatchObject({ id: "x1", releaseRequestId: "req_1" });
  });
  it("refuses a malformed release request id", async () => {
    const { GET } = await import("../route");
    expect((await GET(new NextRequest("https://v19.test/api/desktop/environments/deployments?releaseRequestId=bad%20id"))).status).toBe(400);
    expect(mocks.findMany).not.toHaveBeenCalled();
  });
});
