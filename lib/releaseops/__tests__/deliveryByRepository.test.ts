import { describe, expect, it } from "vitest";
import { deliveryByRepository, deliveryCsv, parseWindowDays, type DeliveryRow } from "../deliveryByRepository";

const row = (repo: string, conclusion: string | null, minutes: number | null, rollbackStatus = "not_started", day = "2026-11-20"): DeliveryRow => {
  const createdAt = new Date(`${day}T10:00:00Z`);
  return { repositoryFullName: repo, status: conclusion ? "completed" : "in_progress", conclusion, createdAt, completedAt: minutes === null ? null : new Date(createdAt.getTime() + minutes * 60_000), rollbackStatus };
};

describe("delivery by repository", () => {
  it("counts only recorded outcomes and sorts by activity", () => {
    const r = deliveryByRepository([row("acme/api", "success", 4), row("acme/api", "failure", 6, "succeeded"), row("acme/api", null, null), row("acme/web", "success", 2, "not_started", "2026-11-25")], 28);
    expect(r[0]).toMatchObject({ repository: "acme/api", deployments: 3, perWeek: 0.8, succeeded: 1, failed: 1, failureRatePercent: 50, medianSeconds: 300, rollbacks: 1 });
    expect(r[1]).toMatchObject({ repository: "acme/web", deployments: 1, failureRatePercent: 0, lastDeploymentAt: "2026-11-25T10:00:00.000Z" });
  });
  it("reports no failure rate when nothing has finished", () => {
    expect(deliveryByRepository([row("a/b", null, null)], 30)[0].failureRatePercent).toBeNull();
  });
  it("writes CSV that spreadsheets cannot run as a formula", () => {
    const csv = deliveryCsv(deliveryByRepository([row("=cmd|x", "success", 1), row('a,"b"', "success", 1)], 30), 30);
    expect(csv.split("\n")[0]).toBe("repository,window_days,deployments,per_week,succeeded,failed,failure_rate_percent,median_run_seconds,rollbacks,last_deployment_at,median_lead_time_seconds,lead_time_samples");
    expect(csv).toContain("'=cmd|x,");
    expect(csv).toContain('"a,""b""",');
  });
  it("accepts a 7 to 90 day window only", () => {
    expect(parseWindowDays(null)).toBe(30);
    expect(parseWindowDays("7")).toBe(7);
    expect(parseWindowDays("91")).toBeNull();
    expect(parseWindowDays("3.5")).toBeNull();
  });
  it("measures lead time only from successful runs with a recorded commit time", () => {
    const withCommit = (conclusion: string, commitMinutesBefore: number | null, minutes: number) => ({ ...row("acme/api", conclusion, minutes), sourceCommittedAt: commitMinutesBefore === null ? null : new Date(new Date("2026-11-20T10:00:00Z").getTime() - commitMinutesBefore * 60_000) });
    const r = deliveryByRepository([withCommit("success", 60, 10), withCommit("success", 120, 10), withCommit("failure", 5, 10), withCommit("success", null, 10)], 30)[0];
    expect(r.leadTimeSamples).toBe(2);
    expect(r.medianLeadTimeSeconds).toBe(Math.round((70 * 60 + 130 * 60) / 2));
    expect(deliveryByRepository([row("a/b", "success", 3)], 30)[0]).toMatchObject({ medianLeadTimeSeconds: null, leadTimeSamples: 0 });
  });
});
