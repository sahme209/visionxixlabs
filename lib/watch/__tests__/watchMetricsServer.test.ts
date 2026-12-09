import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  watchMetricCheck: { findMany: vi.fn(), updateMany: vi.fn(), update: vi.fn(), count: vi.fn(), create: vi.fn(), findFirst: vi.fn(), delete: vi.fn() },
  watchMetricResult: { findMany: vi.fn(), create: vi.fn() },
  watchService: { findMany: vi.fn(), findFirst: vi.fn() },
  hostingRollout: { findFirst: vi.fn() },
  deploymentExecution: { findFirst: vi.fn() },
}));
const audit = vi.hoisted(() => vi.fn(async () => undefined));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => ({ prisma: db }));
vi.mock("@/lib/releaseops/auditEventResponder", () => ({ appendAuditEvent: audit }));
vi.mock("@/lib/integrations/signals/signalConnection", () => ({ loadSignalConnection: vi.fn() }));

import { canaryMetricRollbackReason, releaseMetricLines, runMetricChecks, saveMetricCheck } from "../watchMetricsServer";

const now = new Date("2026-12-09T11:00:00Z");
const service = { id: "svc", organizationId: "org", name: "Checkout", environmentId: "env", repositoryFullName: "acme/checkout", hostingAppId: null as string | null, rollbackMode: "rollback", windowMinutes: 60, rollbackUserId: "u1" };
const check = { id: "m1", organizationId: "org", serviceId: "svc", name: "Error rate", provider: "prometheus", query: "sum(rate(errors[5m]))", direction: "lower_is_better", warnPercent: 20, failPercent: 50, minChange: 0, enabled: true, lastRunAt: null, lastVerdict: null };

beforeEach(() => {
  vi.clearAllMocks();
  db.watchMetricCheck.findMany.mockResolvedValue([check]);
  db.watchMetricCheck.updateMany.mockResolvedValue({ count: 1 });
  db.watchMetricCheck.update.mockResolvedValue({});
  db.watchMetricResult.create.mockResolvedValue({});
  db.watchService.findMany.mockResolvedValue([service]);
  db.hostingRollout.findFirst.mockResolvedValue(null);
  db.deploymentExecution.findFirst.mockResolvedValue({ id: "exec1", completedAt: new Date("2026-12-09T10:30:00Z") });
});

describe("runMetricChecks", () => {
  it("compares a release inside its soak window with before it, records it and audits a new failure once", async () => {
    const query = vi.fn(async ({ from }: { from: Date }) => (from < new Date("2026-12-09T10:30:00Z") ? [1, 1, 1] : [2, 2, 2]));
    const r = await runMetricChecks({ query }, now);
    expect(r.ran).toBe(1);
    expect(r.services.map((s) => s.id)).toEqual(["svc"]);
    expect(query).toHaveBeenCalledWith(expect.objectContaining({ organizationId: "org", provider: "prometheus", query: check.query, from: new Date("2026-12-09T10:30:00Z"), to: now }));
    expect(query).toHaveBeenCalledWith(expect.objectContaining({ from: new Date("2026-12-09T10:00:00Z"), to: new Date("2026-12-09T10:30:00Z") }));
    expect(db.watchMetricResult.create).toHaveBeenCalledWith({ data: expect.objectContaining({ checkId: "m1", executionId: "exec1", canaryRolloutId: null, verdict: "failing", current: 2, baseline: 1 }) });
    expect(audit).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ kind: "watch.metric_failing", outcome: "error" }));
  });

  it("keeps what each comparison compared: check, provider, query, direction and both windows", async () => {
    await runMetricChecks({ query: vi.fn(async () => [1, 1, 1]) }, now);
    expect(db.watchMetricResult.create).toHaveBeenCalledWith({ data: expect.objectContaining({
      checkName: "Error rate", provider: "prometheus", query: check.query, direction: "lower_is_better",
      currentFrom: new Date("2026-12-09T10:30:00Z"), currentTo: now, baselineFrom: new Date("2026-12-09T10:00:00Z"), baselineTo: new Date("2026-12-09T10:30:00Z"),
    }) });
  });

  it("log checks keep the window they counted (the newest two minutes left out)", async () => {
    db.watchMetricCheck.findMany.mockResolvedValue([{ ...check, provider: "datadog_logs", query: "service:checkout status:error" }]);
    await runMetricChecks({ query: vi.fn(async () => [1, 1, 1]) }, now);
    expect(db.watchMetricResult.create).toHaveBeenCalledWith({ data: expect.objectContaining({ currentTo: new Date("2026-12-09T10:58:00Z"), baselineTo: new Date("2026-12-09T10:30:00Z") }) });
  });

  it("still saves the result before the migration that keeps what was compared", async () => {
    db.watchMetricResult.create.mockRejectedValueOnce(Object.assign(new Error("column does not exist"), { code: "P2022" })).mockResolvedValueOnce({});
    expect((await runMetricChecks({ query: vi.fn(async () => [1, 1, 1]) }, now)).ran).toBe(1);
    expect(db.watchMetricResult.create).toHaveBeenCalledTimes(2);
    expect(db.watchMetricResult.create.mock.calls[1]![0].data).not.toHaveProperty("query");
  });

  it("does nothing outside the soak window", async () => {
    db.deploymentExecution.findFirst.mockResolvedValue({ id: "exec1", completedAt: new Date("2026-12-09T09:00:00Z") });
    const query = vi.fn();
    expect(await runMetricChecks({ query }, now)).toEqual({ ran: 0, services: [] });
    expect(query).not.toHaveBeenCalled();
    expect(db.watchMetricCheck.updateMany).not.toHaveBeenCalled();
  });

  it("judges a running V19 Hosting canary from when it started, and leaves acting to the canary", async () => {
    db.watchService.findMany.mockResolvedValue([{ ...service, hostingAppId: "app1" }]);
    db.hostingRollout.findFirst.mockResolvedValue({ id: "ro1", canaryStepAt: new Date("2026-12-09T10:50:00Z"), canaryStats: { minutes: [{ at: "2026-12-09T10:41:00Z" }] } });
    const query = vi.fn(async () => [1, 1, 1]);
    const r = await runMetricChecks({ query }, now);
    expect(r).toEqual({ ran: 1, services: [] });
    expect(query).toHaveBeenCalledWith(expect.objectContaining({ from: new Date("2026-12-09T10:40:00Z"), to: now }));
    expect(db.watchMetricResult.create).toHaveBeenCalledWith({ data: expect.objectContaining({ canaryRolloutId: "ro1", executionId: null, verdict: "pass" }) });
  });

  it("records an unreadable metric as unknown, never as a pass", async () => {
    const r = await runMetricChecks({ query: vi.fn(async () => { throw new Error("prometheus_api_failed:401"); }) }, now);
    expect(r.ran).toBe(1);
    expect(db.watchMetricResult.create).toHaveBeenCalledWith({ data: expect.objectContaining({ verdict: "unknown", reason: "Error rate: V19 couldn't read the metric (prometheus_api_failed:401)." }) });
    expect(audit).not.toHaveBeenCalled();
  });

  it("skips a check another run already claimed", async () => {
    db.watchMetricCheck.updateMany.mockResolvedValue({ count: 0 });
    const query = vi.fn();
    expect((await runMetricChecks({ query }, now)).ran).toBe(0);
    expect(query).not.toHaveBeenCalled();
  });
});

describe("reading results", () => {
  it("gives the newest line per existing check for a release", async () => {
    db.watchMetricCheck.findMany.mockResolvedValue([{ id: "m1", name: "Error rate" }]);
    db.watchMetricResult.findMany.mockResolvedValue([
      { checkId: "m1", verdict: "failing", reason: "new", at: new Date("2026-12-09T10:55:00Z") },
      { checkId: "m1", verdict: "pass", reason: "old", at: new Date("2026-12-09T10:50:00Z") },
      { checkId: "removed", verdict: "failing", reason: "gone", at: now },
    ]);
    expect(await releaseMetricLines("svc", "exec1")).toEqual([{ name: "Error rate", verdict: "failing", reason: "new" }]);
  });
  it("is empty when results can't be read", async () => {
    db.watchMetricCheck.findMany.mockRejectedValue(new Error("down"));
    expect(await releaseMetricLines("svc", "exec1")).toEqual([]);
  });
  it("gives a canary rollback reason only for a failing metric of an enabled check", async () => {
    db.watchMetricResult.findMany.mockResolvedValue([{ checkId: "m1", verdict: "failing", reason: "Error rate: 2, was 1, 100% worse (fails at 50%).", at: now }]);
    db.watchMetricCheck.findMany.mockResolvedValue([{ id: "m1" }]);
    expect(await canaryMetricRollbackReason("ro1")).toBe("a metric got much worse: Error rate: 2, was 1, 100% worse (fails at 50%)");
    db.watchMetricCheck.findMany.mockResolvedValue([]);
    expect(await canaryMetricRollbackReason("ro1")).toBeNull();
    db.watchMetricResult.findMany.mockRejectedValue(new Error("down"));
    expect(await canaryMetricRollbackReason("ro1")).toBeNull();
  });
});

describe("saveMetricCheck", () => {
  const ctx = { organizationId: "org", userId: "u1" };
  it("adds a check and audits it", async () => {
    db.watchService.findFirst.mockResolvedValue({ id: "svc", name: "Checkout" });
    db.watchMetricCheck.count.mockResolvedValue(0);
    db.watchMetricCheck.create.mockResolvedValue({ id: "new" });
    expect(await saveMetricCheck(ctx, "svc", null, { name: "Errors", provider: "datadog", query: "avg:x{a:b}" })).toEqual({ ok: true, id: "new" });
    expect(audit).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ kind: "watch.metric_check_created" }));
  });
  it("refuses a sixth check and another workspace's service", async () => {
    db.watchService.findFirst.mockResolvedValue({ id: "svc", name: "Checkout" });
    db.watchMetricCheck.count.mockResolvedValue(5);
    expect(await saveMetricCheck(ctx, "svc", null, { name: "Errors", provider: "datadog", query: "x" })).toEqual({ ok: false, error: "too_many_metrics" });
    db.watchService.findFirst.mockResolvedValue(null);
    expect(await saveMetricCheck(ctx, "svc", null, { name: "Errors", provider: "datadog", query: "x" })).toEqual({ ok: false, error: "not_found" });
  });
});
