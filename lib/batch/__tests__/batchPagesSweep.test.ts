import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const db = vi.hoisted(() => ({
  batchRun: { findMany: vi.fn() },
  deploymentIncident: { findMany: vi.fn(), createMany: vi.fn(), updateMany: vi.fn() },
  batchFlow: { findMany: vi.fn() },
  batchTaskRun: { findMany: vi.fn() },
  environment: { findMany: vi.fn() },
}));
vi.mock("@/lib/db", () => ({ prisma: db }));
vi.mock("@/lib/releaseops/auditEventResponder", () => ({ appendAuditEvent: vi.fn(async () => undefined) }));
const order = vi.hoisted(() => ({ calls: [] as string[][] }));
vi.mock("@/lib/cron/fairOrder", () => ({
  shuffleInPlace: <T,>(items: T[]) => { order.calls.push([...(items as string[])]); return items.reverse(); },
}));

import { syncBatchPages } from "../batchPagesServer";

const NOW = new Date("2026-12-09T12:00:00Z");
const run = (organizationId: string, id: string) => ({
  id, organizationId, flowId: `flow_${organizationId}`, trigger: "schedule", status: "failed",
  logicalDate: new Date("2026-12-09T00:00:00Z"), createdAt: new Date("2026-12-09T11:30:00Z"), finishedAt: new Date("2026-12-09T11:50:00Z"),
  slaMissed: false, slaAlertedAt: null, slaDueAt: null,
});

describe("V19 Batch pages sweep", () => {
  beforeEach(() => {
    order.calls = [];
    vi.spyOn(console, "error").mockImplementation(() => {});
    db.batchRun.findMany.mockReset().mockImplementation(async (args: { where: { flowId?: unknown } }) => (args.where.flowId ? [] : [run("ws_a", "r_a"), run("ws_b", "r_b")]));
    db.deploymentIncident.findMany.mockReset().mockResolvedValue([]);
    db.deploymentIncident.createMany.mockReset().mockResolvedValue({ count: 1 });
    db.deploymentIncident.updateMany.mockReset().mockResolvedValue({ count: 0 });
    db.batchTaskRun.findMany.mockReset().mockResolvedValue([]);
    db.environment.findMany.mockReset().mockResolvedValue([]);
    db.batchFlow.findMany.mockReset().mockImplementation(async (args: { where: { organizationId: string } }) => [{ id: `flow_${args.where.organizationId}`, name: "Nightly load", environmentId: null }]);
  });

  it("visits workspaces in shuffled order", async () => {
    await syncBatchPages(NOW);
    expect(order.calls).toEqual([["ws_a", "ws_b"]]);
    const opened = db.deploymentIncident.createMany.mock.calls.map((c) => c[0].data[0].organizationId);
    expect(opened).toEqual(["ws_b", "ws_a"]);
  });

  it("a workspace that fails is counted and logged, and the others are still paged", async () => {
    db.batchFlow.findMany.mockImplementation(async (args: { where: { organizationId: string } }) => {
      if (args.where.organizationId === "ws_b") throw new Error("read failed");
      return [{ id: "flow_ws_a", name: "Nightly load", environmentId: null }];
    });
    const result = await syncBatchPages(NOW);
    expect(result).toMatchObject({ workspaces: 1, opened: 1, failed: 1 });
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining("ws_b"), expect.any(Error));
  });
});
