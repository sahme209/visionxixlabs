import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  rows: vi.fn(async (): Promise<unknown[]> => []),
  approval: vi.fn(async (): Promise<unknown> => null),
  execution: vi.fn(async (): Promise<unknown> => null),
  ticket: vi.fn(async (_a?: unknown): Promise<unknown> => null),
  close: vi.fn(async () => ({ count: 2 })),
}));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => ({ prisma: {
  releaseEmailDelivery: { findMany: db.rows, updateMany: db.close },
  deployApprovalRequest: { findFirst: db.approval },
  v19ChangeTicket: { findFirst: db.ticket },
  deploymentExecution: { findFirst: db.execution },
} }));

import * as server from "../releaseEmailNotificationsServer";

describe("retryReleaseEmails", () => {
  beforeEach(() => { vi.clearAllMocks(); });
  const now = new Date("2026-12-07T12:00:00Z");

  it("looks only at queued or failed rows between 2 minutes and 24 hours old", async () => {
    await server.retryReleaseEmails(now);
    expect(db.rows).toHaveBeenCalledWith(expect.objectContaining({ where: {
      status: { in: ["queued", "failed"] },
      createdAt: { gt: new Date(now.getTime() - server.RELEASE_EMAIL_RETRY_MAX_AGE_MS), lt: new Date(now.getTime() - server.RELEASE_EMAIL_RETRY_MIN_AGE_MS) },
    } }));
  });

  it("re-reads a still-pending approval request and mails it again", async () => {
    db.rows.mockResolvedValueOnce([
      { organizationId: "org1", userId: "a", deliveryKey: "approval_requested:r1" },
      { organizationId: "org1", userId: "b", deliveryKey: "approval_requested:r1" },
    ]);
    db.approval.mockResolvedValueOnce({ id: "r1", organizationId: "org1", environmentId: "env1", repositoryFullName: "acme/web", commitSha: "a".repeat(40), reason: "fix", requestedBy: "req", approverGroupId: null });
    expect(await server.retryReleaseEmails(now)).toEqual({ subjects: 1, cancelled: 0 });
    expect(db.approval).toHaveBeenCalledWith(expect.objectContaining({ where: { id: "r1", organizationId: "org1", status: "pending", expiresAt: { gt: now } } }));
    expect(db.close).not.toHaveBeenCalled();
  });

  it("closes rows for an approval that was already decided, instead of mailing it", async () => {
    db.rows.mockResolvedValueOnce([{ organizationId: "org1", userId: "a", deliveryKey: "approval_requested:gone" }]);
    expect(await server.retryReleaseEmails(now)).toEqual({ subjects: 0, cancelled: 2 });
    expect(db.close).toHaveBeenCalledWith({ where: { organizationId: "org1", deliveryKey: "approval_requested:gone", userId: { in: ["a"] }, status: { in: ["queued", "failed"] } }, data: { status: "cancelled" } });
  });

  it("does not mail a 'succeeded' email for a deployment whose recorded outcome is not success", async () => {
    db.rows.mockResolvedValueOnce([{ organizationId: "org1", userId: "a", deliveryKey: "deploy_succeeded:x1" }]);
    db.execution.mockResolvedValueOnce({ id: "x1", organizationId: "org1", environmentId: "env1", repositoryFullName: "acme/web", sourceCommitSha: null, sourceRef: null, workflowUrl: null, conclusion: "failure" });
    expect(await server.retryReleaseEmails(now)).toEqual({ subjects: 0, cancelled: 2 });
  });

  it("leaves rows alone when the subject can't be read, and never throws", async () => {
    db.rows.mockResolvedValueOnce([{ organizationId: "org1", userId: "a", deliveryKey: "deploy_failed:x1" }]);
    db.execution.mockRejectedValueOnce(new Error("db"));
    expect(await server.retryReleaseEmails(now)).toEqual({ subjects: 0, cancelled: 0 });
    expect(db.close).not.toHaveBeenCalled();
    db.rows.mockRejectedValueOnce(new Error("db"));
    expect(await server.retryReleaseEmails(now)).toEqual({ subjects: 0, cancelled: 0 });
  });
});
