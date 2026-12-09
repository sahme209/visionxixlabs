import { describe, expect, it } from "vitest";
import { batchIncidentId, batchPageWhy, batchSeverity, describeBatchPage, fixedBy, planBatchPages, type BatchPageRun } from "../batchPages";

const run = (over: Partial<BatchPageRun> = {}): BatchPageRun => ({
  id: "run1", flowId: "f1", flowName: "nightly-ledger", trigger: "schedule", status: "failed",
  logicalDate: new Date("2030-01-02T02:00:00Z"), createdAt: new Date("2030-01-02T02:00:05Z"), finishedAt: new Date("2030-01-02T02:20:00Z"),
  slaMissed: false, slaAlertedAt: null, slaDueAt: null, failedTasks: ["load"], environmentName: "Production", environmentTier: "prod", ...over,
});

describe("which runs page", () => {
  it("pages failures and missed SLAs, never backfills or cancelled late runs", () => {
    expect(batchPageWhy(run())).toBe("failed");
    expect(batchPageWhy(run({ status: "running", slaMissed: true }))).toBe("sla");
    expect(batchPageWhy(run({ slaMissed: true }))).toBe("failed_and_sla");
    expect(batchPageWhy(run({ trigger: "backfill" }))).toBeNull();
    expect(batchPageWhy(run({ status: "cancelled", slaMissed: true }))).toBeNull();
    expect(batchPageWhy(run({ status: "succeeded" }))).toBeNull();
  });
  it("is fixed only by a later success of the same flow for that data date or later", () => {
    const later = (over = {}) => ({ flowId: "f1", status: "succeeded", logicalDate: new Date("2030-01-02T02:00:00Z"), createdAt: new Date("2030-01-02T03:00:00Z"), ...over });
    expect(fixedBy(run(), [later()])).toBe(true);
    expect(fixedBy(run(), [later({ flowId: "f2" })])).toBe(false);
    expect(fixedBy(run(), [later({ status: "failed" })])).toBe(false);
    expect(fixedBy(run(), [later({ logicalDate: new Date("2030-01-01T02:00:00Z") })])).toBe(false);
    expect(fixedBy(run(), [later({ createdAt: new Date("2030-01-02T01:00:00Z") })])).toBe(false);
  });
});

describe("what the page says", () => {
  it("sizes severity by environment, one step lower when it only ran late", () => {
    expect(batchSeverity("prod", "failed")).toBe("high");
    expect(batchSeverity("prod", "sla")).toBe("medium");
    expect(batchSeverity("stage", "failed")).toBe("medium");
    expect(batchSeverity(null, "failed")).toBe("low");
    expect(batchSeverity(null, "sla")).toBe("low");
  });
  it("names the flow, environment, data date and failed tasks", () => {
    const d = describeBatchPage(run(), "failed");
    expect(d.title).toBe("Batch flow nightly-ledger in Production failed");
    expect(d.summary).toContain("Failed tasks: load.");
    expect(d.summary).toContain("2030-01-02T02:00:00.000Z");
    const late = describeBatchPage(run({ status: "running", slaMissed: true, failedTasks: [], slaDueAt: new Date("2030-01-02T03:00:00Z") }), "sla");
    expect(late.title).toBe("Batch flow nightly-ledger in Production missed its SLA");
    expect(late.summary).toContain("It is still running.");
    expect(late.summary).toContain("due by 2030-01-02T03:00:00.000Z");
  });
});

describe("plan", () => {
  it("opens one incident per run with a stable id and resolves fixed ones, never guessing on an unread run", () => {
    const fixedLater = [{ flowId: "f2", status: "succeeded", logicalDate: new Date("2030-01-02T02:00:00Z"), createdAt: new Date("2030-01-02T04:00:00Z") }];
    const plan = planBatchPages({
      runs: [run(), run({ id: "run2", flowId: "f2" }), run({ id: "run3", trigger: "backfill" })],
      later: fixedLater,
      open: [{ id: batchIncidentId("old"), run: { flowId: "f2", logicalDate: new Date("2030-01-01T02:00:00Z"), createdAt: new Date("2030-01-01T02:00:00Z") } }, { id: "btinc_unread", run: null }],
    });
    expect(plan.open.map((p) => p.runId)).toEqual(["run1"]);
    expect(plan.open[0]).toMatchObject({ id: batchIncidentId("run1"), severity: "high" });
    expect(batchIncidentId("run1")).toMatch(/^btinc_[0-9a-f]{32}$/);
    expect(batchIncidentId("run1")).toBe(batchIncidentId("run1"));
    expect(plan.resolve).toEqual([batchIncidentId("old")]);
  });
});
