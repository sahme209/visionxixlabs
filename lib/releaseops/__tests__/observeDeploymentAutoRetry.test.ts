// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => {
  const row = { id: "x1", organizationId: "o", environmentId: "env1", repositoryFullName: "acme/api", sourceRef: "main", sourceCommitSha: "a".repeat(40), dispatchCommitSha: null, workflowRunId: "99", status: "in_progress", conclusion: null as string | null, rollbackStatus: "not_started", updatedAt: new Date(1), lastObservedAt: null, triggeredByUserId: "u1", autoRetryCount: 0, createdAt: new Date("2026-12-01T09:00:00Z") };
  return {
    row,
    findFirst: vi.fn(async (): Promise<unknown> => ({ ...row })),
    updateMany: vi.fn(async () => ({ count: 1 })),
    run: vi.fn(async () => ({ ok: true, data: { status: "completed", conclusion: "failure", rollback: "not_started", htmlUrl: "https://github.com/acme/api/actions/runs/99", headSha: "a".repeat(40), createdAt: "2026-12-01T09:00:00Z", updatedAt: "2026-12-01T09:10:00Z", headCommitAt: null } })),
    retry: vi.fn(async (): Promise<{ retried: true; attempt: number } | { retried: false; reason: string }> => ({ retried: true, attempt: 1 })),
    announce: vi.fn(async () => undefined),
    mirror: vi.fn(async () => undefined),
    incident: vi.fn(async () => "depinc_x"),
  };
});
vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => ({ prisma: { deploymentExecution: { findFirst: m.findFirst, updateMany: m.updateMany } } }));
vi.mock("@/lib/connectors/github/resolveTenantScopedToken", () => ({ parseRepositoryFullName: () => ({ owner: "acme", repo: "api" }), resolveTenantScopedToken: async () => ({ ok: true, token: "t" }) }));
vi.mock("@/lib/connectors/github/githubWriteClient", () => ({ getWorkflowRun: m.run }));
vi.mock("@/lib/releaseops/auditEventResponder", () => ({ appendAuditEvent: vi.fn(async () => true) }));
vi.mock("@/lib/releaseops/commitLeadTime", () => ({ boundCommitTime: () => null }));
vi.mock("@/lib/releaseops/deploymentOutcomeEvents", () => ({ announceDeploymentOutcome: m.announce }));
vi.mock("@/lib/releaseops/githubDeploymentMirror", () => ({ mirrorDeploymentToGithub: m.mirror }));
vi.mock("@/lib/releaseops/autoRetryDeployment", () => ({ autoRetryFailedDeployment: m.retry }));
vi.mock("@/lib/releaseops/failedDeploymentIncident", () => ({ recordFailedDeploymentIncident: m.incident }));

import { observeDeploymentExecution } from "../observeDeploymentExecution";

const observe = () => observeDeploymentExecution({ organizationId: "o", id: "x1", actorUserId: null });

beforeEach(() => { vi.clearAllMocks(); m.retry.mockResolvedValue({ retried: true, attempt: 1 }); });

describe("observeDeploymentExecution with automatic retry", () => {
  it("holds the failure announcement while a retry runs", async () => {
    const result = await observe();
    expect(m.retry).toHaveBeenCalledWith(expect.objectContaining({ conclusion: "failure", owner: "acme", repo: "api", installationToken: "t" }));
    expect(m.announce).not.toHaveBeenCalled();
    expect(m.mirror).not.toHaveBeenCalled();
    expect(m.incident).not.toHaveBeenCalled();
    expect(result.ok).toBe(true);
  });

  it("announces the failure when no retry happens", async () => {
    m.retry.mockResolvedValue({ retried: false, reason: "not_enabled" });
    await observe();
    expect(m.announce).toHaveBeenCalledWith(expect.anything(), "failure");
    expect(m.mirror).toHaveBeenCalled();
    expect(m.incident).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ conclusion: "failure", rollback: "not_started", workflowUrl: "https://github.com/acme/api/actions/runs/99", execution: expect.objectContaining({ id: "x1", environmentId: "env1" }) }));
  });

  it("never considers a retry for a success or a wrong-commit run", async () => {
    m.run.mockResolvedValueOnce({ ok: true, data: { status: "completed", conclusion: "success", rollback: "not_started", htmlUrl: "u", headSha: "a".repeat(40), createdAt: "2026-12-01T09:00:00Z", updatedAt: "2026-12-01T09:10:00Z", headCommitAt: null } });
    await observe();
    m.run.mockResolvedValueOnce({ ok: true, data: { status: "completed", conclusion: "failure", rollback: "not_started", htmlUrl: "u", headSha: "b".repeat(40), createdAt: "2026-12-01T09:00:00Z", updatedAt: "2026-12-01T09:10:00Z", headCommitAt: null } });
    await observe();
    expect(m.retry).not.toHaveBeenCalled();
    expect(m.announce).toHaveBeenCalledTimes(2);
    expect(m.announce).toHaveBeenLastCalledWith(expect.anything(), "source_mismatch");
  });
});
