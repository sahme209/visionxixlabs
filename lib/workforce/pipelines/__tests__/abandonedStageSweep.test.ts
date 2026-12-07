import { beforeEach, describe, expect, it, vi } from "vitest";

const f = vi.hoisted(() => ({ find: vi.fn(), claim: vi.fn(), readRun: vi.fn(), runUpdate: vi.fn(), audit: vi.fn() }));
vi.mock("@/lib/db", () => ({ prisma: { pipelineRun: { findUnique: f.readRun, update: f.runUpdate }, pipelineStageRun: { findMany: f.find, updateMany: f.claim, update: vi.fn() } } }));
vi.mock("@/lib/audit/secureAudit", () => ({ record: f.audit }));
vi.mock("@/lib/webhooks/dispatchWebhookEvent", () => ({ dispatchWebhookEvent: vi.fn() }));
vi.mock("../stageExecutorRegistry", () => ({ bootstrapStageExecutorRegistry: vi.fn(), getStageExecutor: vi.fn() }));
vi.mock("../mintPipelineStageApproval", () => ({ mintPipelineStageApproval: vi.fn() }));
import { ABANDONED_STAGE_MS, failAbandonedPipelineStages } from "../pipelineRunner";

const run = { id: "run_1", organizationId: "org_1", pipelineId: "triage", correlationId: "c", triggeredBy: "u" };
const stuck = { id: "sr_1", stageId: "s1", stageKind: "noop", ordering: 0, run };
const now = new Date("2026-12-07T12:00:00Z");

beforeEach(() => {
  vi.clearAllMocks();
  f.readRun.mockResolvedValue(null); // advancePipelineRun reads the run; null ends it quietly
});

describe("failAbandonedPipelineStages", () => {
  it("only looks at non-coding stages running longer than the cutoff", async () => {
    f.find.mockResolvedValue([]);
    await failAbandonedPipelineStages(now);
    const where = f.find.mock.calls[0][0].where;
    expect(where.status).toBe("running");
    expect(where.startedAt.lt.getTime()).toBe(now.getTime() - ABANDONED_STAGE_MS);
    expect(where.run).toEqual({ pipelineId: { not: "ai_coding" } });
  });

  it("fails the stage without re-running it, audits, and advances the run", async () => {
    f.find.mockResolvedValue([stuck]);
    f.claim.mockResolvedValue({ count: 1 });
    expect(await failAbandonedPipelineStages(now)).toEqual({ failed: 1 });
    const call = f.claim.mock.calls[0][0];
    expect(call.where).toMatchObject({ id: "sr_1", status: "running" });
    expect(call.data.status).toBe("failed");
    expect(f.audit).toHaveBeenCalledTimes(1);
    expect(f.readRun).toHaveBeenCalledWith(expect.objectContaining({ where: { id: "run_1" } }));
  });

  it("skips a stage that finished between the read and the update", async () => {
    f.find.mockResolvedValue([stuck]);
    f.claim.mockResolvedValue({ count: 0 });
    expect(await failAbandonedPipelineStages(now)).toEqual({ failed: 0 });
    expect(f.audit).not.toHaveBeenCalled();
    expect(f.readRun).not.toHaveBeenCalled();
  });
});
