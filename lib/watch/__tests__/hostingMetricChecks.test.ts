import { beforeEach, describe, expect, it, vi } from "vitest";
import { compareMetric, HOSTING_CHECK_PRESETS, HOSTING_MIN_REQUESTS_PER_MINUTE, hostingMinuteSeries, METRIC_CONNECTION, unreadableMetric, validateMetricCheck } from "../metricVerification";

const db = vi.hoisted(() => ({
  watchMetricCheck: { findMany: vi.fn(), create: vi.fn(), count: vi.fn(), updateMany: vi.fn(), update: vi.fn() },
  watchMetricResult: { create: vi.fn() },
  watchService: { findFirst: vi.fn(), findMany: vi.fn() },
  hostingTarget: { findMany: vi.fn() },
  hostingSlotSample: { findMany: vi.fn() },
  hostingRollout: { findFirst: vi.fn() },
  deploymentExecution: { findFirst: vi.fn() },
}));
const audit = vi.hoisted(() => vi.fn(async () => undefined));
const loadSignalConnection = vi.hoisted(() => vi.fn());
vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => ({ prisma: db }));
vi.mock("@/lib/releaseops/auditEventResponder", () => ({ appendAuditEvent: audit }));
vi.mock("@/lib/integrations/signals/signalConnection", () => ({ loadSignalConnection }));

import { addHostingChecks, queryMetricSeries, readHostingSeries, runMetricChecks, saveMetricCheck } from "../watchMetricsServer";

const at = (m: number) => new Date(Date.UTC(2026, 11, 9, 10, m));
const sample = (m: number, requests: number, status5xx: number, p95Ms: number | null = 100) => ({ at: at(m), requests, status5xx, p95Ms });

describe("hostingMinuteSeries (pure)", () => {
  it("gives the 5xx share per minute, adding slots of the same minute together", () => {
    expect(hostingMinuteSeries([sample(0, 50, 1), sample(0, 50, 1), sample(1, 20, 5)], "5xx_share")).toEqual([2, 25]);
  });
  it("leaves out quiet minutes instead of counting them as 0", () => {
    expect(hostingMinuteSeries([sample(0, HOSTING_MIN_REQUESTS_PER_MINUTE - 1, 0), sample(1, 0, 0), sample(2, 10, 0)], "5xx_share")).toEqual([0]);
  });
  it("takes the slowest slot's p95 so one slow slot isn't averaged away, and skips minutes without a p95", () => {
    expect(hostingMinuteSeries([sample(0, 10, 0, 120), sample(0, 10, 0, 900), sample(1, 10, 0, null), sample(2, 10, 0, 80)], "p95_ms")).toEqual([900, 80]);
  });
  it("orders minutes oldest first and never reports more errors than requests", () => {
    expect(hostingMinuteSeries([sample(5, 10, 20), sample(1, 10, 1)], "5xx_share")).toEqual([10, 100]);
  });
});

describe("V19 Hosting checks: validation, wording and presets (pure)", () => {
  it("needs no connection and accepts only the two known measures", () => {
    expect(METRIC_CONNECTION.v19_hosting).toBeNull();
    expect(validateMetricCheck({ name: "Errors", provider: "v19_hosting", query: "5xx_share" }).ok).toBe(true);
    expect(validateMetricCheck({ name: "Errors", provider: "v19_hosting", query: "sum(rate(x[5m]))" })).toEqual({ ok: false, error: "query_invalid" });
    for (const p of HOSTING_CHECK_PRESETS) expect(validateMetricCheck(p as unknown as Record<string, unknown>).ok).toBe(true);
  });
  it("writes values with their unit", () => {
    const [errors, slow] = HOSTING_CHECK_PRESETS;
    expect(compareMetric(errors, [4, 4, 4], [1, 1, 1]).reason).toBe("Server errors (V19 Hosting): 4%, was 1% before this release went live, 300% worse (fails at 100%).");
    expect(compareMetric(slow, [300, 300, 300], [180, 180, 180], "canary").reason).toBe("Slow responses (V19 Hosting): 300 ms, was 180 ms before the gradual rollout started, 66.7% worse (fails at 50%).");
  });
  it("keeps a quiet app from failing on noise: a rise under one percentage point is in line", () => {
    expect(compareMetric(HOSTING_CHECK_PRESETS[0], [0.4, 0.4, 0.4], [0.1, 0.1, 0.1]).verdict).toBe("pass");
    expect(compareMetric(HOSTING_CHECK_PRESETS[0], [2, 2, 2], [0, 0, 0]).verdict).toBe("failing");
  });
  it("says plainly when the service lost its Hosting app", () => {
    expect(unreadableMetric("Server errors", "hosting_app_not_linked")).toMatchObject({ verdict: "unknown", reason: expect.stringContaining("isn't linked to a V19 Hosting app") });
  });
});

describe("V19 Hosting checks: reading and setup", () => {
  const ctx = { organizationId: "org", userId: "u1" };
  beforeEach(() => {
    vi.clearAllMocks();
    db.hostingTarget.findMany.mockResolvedValue([{ serverId: "srv", slot: "app-prod" }]);
    db.watchService.findFirst.mockResolvedValue({ id: "svc", name: "Checkout", hostingAppId: "app1" });
    db.watchMetricCheck.findMany.mockResolvedValue([]);
    db.watchMetricCheck.create.mockResolvedValue({ id: "new" });
  });

  it("reads only this app's slots in this environment, without any connection", async () => {
    db.hostingSlotSample.findMany.mockResolvedValue([sample(0, 10, 1), sample(1, 10, 0)]);
    const series = await queryMetricSeries({ organizationId: "org", provider: "v19_hosting", query: "5xx_share", from: at(0), to: at(5), now: at(5), hosting: { appId: "app1", environmentId: "env" } });
    expect(series).toEqual([10, 0]);
    expect(loadSignalConnection).not.toHaveBeenCalled();
    expect(db.hostingTarget.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { organizationId: "org", appId: "app1", environmentId: "env" } }));
    expect(db.hostingSlotSample.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { organizationId: "org", OR: [{ serverId: "srv", slot: "app-prod" }], at: { gt: at(0), lte: at(5) } } }));
  });

  it("refuses to read without a linked app, and gives no values when the app has no slot there", async () => {
    await expect(readHostingSeries("org", null, "p95_ms", at(0), at(5))).rejects.toThrow("hosting_app_not_linked");
    db.hostingTarget.findMany.mockResolvedValue([]);
    expect(await readHostingSeries("org", { appId: "app1", environmentId: "env" }, "p95_ms", at(0), at(5))).toEqual([]);
    expect(db.hostingSlotSample.findMany).not.toHaveBeenCalled();
  });

  it("the Watch cron passes the service's app, and no traffic is unknown, never a pass", async () => {
    const check = { id: "m1", organizationId: "org", serviceId: "svc", ...HOSTING_CHECK_PRESETS[0], enabled: true, lastRunAt: null, lastVerdict: null };
    db.watchMetricCheck.findMany.mockResolvedValue([check]);
    db.watchMetricCheck.updateMany.mockResolvedValue({ count: 1 });
    db.watchMetricCheck.update.mockResolvedValue({});
    db.watchMetricResult.create.mockResolvedValue({});
    db.watchService.findMany.mockResolvedValue([{ id: "svc", organizationId: "org", environmentId: "env", repositoryFullName: "acme/checkout", hostingAppId: "app1", windowMinutes: 60 }]);
    db.hostingRollout.findFirst.mockResolvedValue(null);
    db.deploymentExecution.findFirst.mockResolvedValue({ id: "exec1", completedAt: new Date("2026-12-09T10:30:00Z") });
    const query = vi.fn(async () => [] as number[]);
    await runMetricChecks({ query }, new Date("2026-12-09T11:00:00Z"));
    expect(query).toHaveBeenCalledWith(expect.objectContaining({ provider: "v19_hosting", query: "5xx_share", hosting: { appId: "app1", environmentId: "env" } }));
    expect(db.watchMetricResult.create).toHaveBeenCalledWith({ data: expect.objectContaining({ verdict: "unknown" }) });
  });

  it("adds both checks in one press, audited, and only the missing ones the next time", async () => {
    expect(await addHostingChecks(ctx, "svc")).toEqual({ ok: true, added: 2 });
    expect(db.watchMetricCheck.create).toHaveBeenCalledTimes(2);
    expect(audit).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ kind: "watch.metric_check_created", detailJson: expect.objectContaining({ provider: "v19_hosting", oneClick: true }) }));
    vi.clearAllMocks();
    db.watchService.findFirst.mockResolvedValue({ id: "svc", name: "Checkout", hostingAppId: "app1" });
    db.watchMetricCheck.findMany.mockResolvedValue([{ provider: "v19_hosting", query: "5xx_share" }]);
    expect(await addHostingChecks(ctx, "svc")).toEqual({ ok: true, added: 1 });
    expect(db.watchMetricCheck.create).toHaveBeenCalledWith({ data: expect.objectContaining({ query: "p95_ms" }) });
  });

  it("refuses without a Hosting app, past the limit, or for another workspace's service", async () => {
    db.watchService.findFirst.mockResolvedValueOnce({ id: "svc", name: "Checkout", hostingAppId: null });
    expect(await addHostingChecks(ctx, "svc")).toEqual({ ok: false, error: "hosting_app_not_linked" });
    db.watchMetricCheck.findMany.mockResolvedValueOnce([1, 2, 3, 4].map((i) => ({ provider: "prometheus", query: `q${i}` })));
    expect(await addHostingChecks(ctx, "svc")).toEqual({ ok: false, error: "too_many_metrics" });
    db.watchService.findFirst.mockResolvedValueOnce(null);
    expect(await addHostingChecks(ctx, "svc")).toEqual({ ok: false, error: "not_found" });
    expect(db.watchMetricCheck.create).not.toHaveBeenCalled();
  });

  it("a hand-made Hosting check also needs the service linked to an app", async () => {
    db.watchService.findFirst.mockResolvedValueOnce({ id: "svc", name: "Checkout", hostingAppId: null });
    expect(await saveMetricCheck(ctx, "svc", null, { name: "Errors", provider: "v19_hosting", query: "5xx_share" })).toEqual({ ok: false, error: "hosting_app_not_linked" });
  });
});
