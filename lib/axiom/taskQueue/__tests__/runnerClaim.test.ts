import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  axiomAgentTask: { findMany: vi.fn(), updateMany: vi.fn(), update: vi.fn(), findUniqueOrThrow: vi.fn() },
  axiomAgentRun: { findUnique: vi.fn() },
}));
const handler = vi.hoisted(() => vi.fn(async () => ({ status: "completed" as const })));
vi.mock("@/lib/db", () => ({ prisma: db }));
vi.mock("../handlers", () => ({ getHandler: () => handler }));

import { processQueue, retryTask, STALE_RUNNING_MS } from "../runner";

const task = (id: string, taskType: string, status = "pending") => ({
  id, taskType, status, provider: "aws", attempts: 0, maxAttempts: 1, dependsOn: [], inputJson: null, sortOrder: 0, errorMessage: null,
});

beforeEach(() => {
  vi.clearAllMocks();
  db.axiomAgentRun.findUnique.mockResolvedValue({ organizationId: "o", userId: "u", cloudAccountId: null });
  db.axiomAgentTask.update.mockResolvedValue({});
});

describe("task queue claims", () => {
  it("runs a task only after winning the claim", async () => {
    db.axiomAgentTask.findMany.mockResolvedValue([task("t1", "scan_cloud")]);
    db.axiomAgentTask.updateMany.mockResolvedValue({ count: 1 });
    const res = await processQueue("run1");
    expect(handler).toHaveBeenCalledTimes(1);
    expect(res.completed).toBe(1);
    const where = db.axiomAgentTask.updateMany.mock.calls[0][0].where;
    expect(where.OR[0]).toEqual({ status: { in: ["pending", "failed"] } });
    const staleBefore = where.OR[1].startedAt.lt as Date;
    expect(Date.now() - staleBefore.getTime()).toBeGreaterThanOrEqual(STALE_RUNNING_MS - 1000);
  });

  it("stops without running anything when another worker holds the task", async () => {
    db.axiomAgentTask.findMany.mockResolvedValue([task("t1", "scan_cloud", "running"), task("t2", "analyze_snapshot")]);
    db.axiomAgentTask.updateMany.mockResolvedValue({ count: 0 });
    const res = await processQueue("run1");
    expect(handler).not.toHaveBeenCalled();
    expect(res.taskResults).toHaveLength(1);
    expect(res.taskResults[0].status).toBe("running");
  });

  it("refuses a second concurrent retry", async () => {
    db.axiomAgentTask.findUniqueOrThrow.mockResolvedValue({ ...task("t1", "scan_cloud", "failed"), maxAttempts: 3, agentRunId: "run1", run: { organizationId: "o", userId: "u", cloudAccountId: null } });
    db.axiomAgentTask.updateMany.mockResolvedValue({ count: 0 });
    const res = await retryTask("t1");
    expect(res.status).toBe("skipped");
    expect(handler).not.toHaveBeenCalled();
  });
});
