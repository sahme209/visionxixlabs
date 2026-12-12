import { describe, expect, it } from "vitest";
import { SCHEDULER_PAGE_CAP, describeSchedulerPage, failedRecently, planSchedulerPages, runMoment, schedulerIncidentId, schedulerJobRef } from "../schedulerWatch";
import type { SchedulerJob, SchedulerRun } from "../schedulerTypes";
import { incidentSource } from "@/lib/onCall/pageNoise";

const now = new Date("2030-01-02T12:00:00Z");
const run = (over: Partial<SchedulerRun> = {}): SchedulerRun => ({ id: "r1", state: "FAILED", normalized: "failed", startedAt: "2030-01-02T11:00:00Z", endedAt: "2030-01-02T11:10:00Z", ...over });
const job = (id: string, lastRun?: SchedulerRun | null): SchedulerJob => ({ id, name: `job ${id}`, paused: false, canTrigger: true, canPause: true, detail: null, ...(lastRun === undefined ? {} : { lastRun }) });
const plan = (jobs: SchedulerJob[], open: Array<{ id: string; releaseId: string }> = []) => planSchedulerPages({ organizationId: "org1", provider: "prefect", label: "Prefect", jobs, open, now });

describe("which runs page", () => {
  it("pages a recent failure, never an old one, a success or an unread state", () => {
    expect(failedRecently(run(), now)).toBe(true);
    expect(failedRecently(run({ endedAt: "2030-01-02T05:59:00Z" }), now)).toBe(false);
    expect(failedRecently(run({ normalized: "succeeded" }), now)).toBe(false);
    expect(failedRecently(run({ normalized: "unknown" }), now)).toBe(false);
    expect(failedRecently(null, now)).toBe(false);
    expect(failedRecently(undefined, now)).toBe(false);
  });
  it("treats a time without a zone as unknown, so the failure counts once", () => {
    expect(runMoment(run({ endedAt: "20300102110000", startedAt: null }))).toBeNull();
    expect(runMoment(run({ endedAt: null, startedAt: "2030-01-02T11:00:00+05:00" }))).toBe(Date.parse("2030-01-02T06:00:00Z"));
    expect(failedRecently(run({ endedAt: "2029-01-01 10:00:00", startedAt: null }), now)).toBe(true);
  });
});

describe("incident identity", () => {
  it("is stable per run and differs by workspace, scheduler, job and run", () => {
    const a = schedulerIncidentId("org1", "prefect", "j1", "r1");
    expect(a).toMatch(/^schinc_[0-9a-f]{32}$/);
    expect(schedulerIncidentId("org1", "prefect", "j1", "r1")).toBe(a);
    for (const other of [schedulerIncidentId("org2", "prefect", "j1", "r1"), schedulerIncidentId("org1", "dagster", "j1", "r1"), schedulerIncidentId("org1", "prefect", "j2", "r1"), schedulerIncidentId("org1", "prefect", "j1", "r2")]) expect(other).not.toBe(a);
    expect(incidentSource(a)).toBe("batch_scheduler");
  });
  it("names the scheduler, job and run, and says how it closes", () => {
    const d = describeSchedulerPage("Control-M", { name: "nightly-ledger", detail: null }, run({ state: "Ended Not OK", endedAt: "20300102110000" }));
    expect(d.title).toBe("Control-M job nightly-ledger failed");
    expect(d.summary).toContain("Run r1 ended as Ended Not OK.");
    expect(d.summary).toContain("resolves this incident when the job's latest run succeeds");
  });
});

describe("plan for one scheduler", () => {
  it("opens one incident per failing job that has none open", () => {
    const p = plan([job("a", run()), job("b", run({ normalized: "succeeded" })), job("c"), job("d", null)]);
    expect(p.open.map((o) => o.jobRef)).toEqual(["prefect:a"]);
    expect(p.open[0].id).toBe(schedulerIncidentId("org1", "prefect", "a", "r1"));
    expect(p.resolve).toEqual([]);
  });
  it("keeps a job that fails again as the one open incident", () => {
    const p = plan([job("a", run({ id: "r2" }))], [{ id: "schinc_x", releaseId: schedulerJobRef("prefect", "a") }]);
    expect(p.open).toEqual([]);
    expect(p.resolve).toEqual([]);
  });
  it("resolves only when the job's latest run is a success", () => {
    const open = [{ id: "i_a", releaseId: "prefect:a" }, { id: "i_b", releaseId: "prefect:b" }, { id: "i_c", releaseId: "prefect:c" }, { id: "i_gone", releaseId: "prefect:gone" }, { id: "i_other", releaseId: "dagster:a" }];
    const p = plan([job("a", run({ id: "r9", normalized: "succeeded" })), job("b", run({ id: "r9", normalized: "running" })), job("c")], open);
    expect(p.resolve).toEqual(["i_a"]);
  });
  it("never touches another scheduler's incident for a job with the same id", () => {
    const p = plan([job("a", run())], [{ id: "i_other", releaseId: "dagster:a" }]);
    expect(p.open).toHaveLength(1);
    expect(p.resolve).toEqual([]);
  });
  it("caps what one check opens and counts the rest as held", () => {
    const p = plan(Array.from({ length: SCHEDULER_PAGE_CAP + 3 }, (_, i) => job(`j${i}`, run({ id: `r${i}` }))));
    expect(p.open).toHaveLength(SCHEDULER_PAGE_CAP);
    expect(p.held).toBe(3);
  });
});
