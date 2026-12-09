// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  hostingRollout: { findMany: vi.fn() },
  watchMetricResult: { findMany: vi.fn() },
  watchTrigger: { findMany: vi.fn() },
  watchService: { findMany: vi.fn() },
  watchMetricCheck: { findMany: vi.fn() },
  environment: { findMany: vi.fn() },
}));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => ({ prisma: db }));

import { readWatchVerification } from "../watchVerificationRead";

const at = new Date("2026-12-09T09:15:00Z");
const row = { serviceId: "svc", checkId: "m1", executionId: "d1", canaryRolloutId: null, at, verdict: "failing", current: 2, baseline: 1, changePercent: 100, reason: "Error rate: 2, was 1." };
const kept = { checkName: "Error rate", provider: "prometheus", query: "sum(errors)", direction: "lower_is_better", currentFrom: new Date("2026-12-09T09:04:00Z"), currentTo: at, baselineFrom: new Date("2026-12-09T08:34:00Z"), baselineTo: new Date("2026-12-09T09:04:00Z") };
const envName = (id: string) => (id === "env1" ? "Production" : id);

beforeEach(() => {
  vi.clearAllMocks();
  db.hostingRollout.findMany.mockResolvedValue([]);
  db.watchMetricResult.findMany.mockResolvedValue([{ ...row, ...kept }]);
  db.watchTrigger.findMany.mockResolvedValue([{ serviceId: "svc", executionId: "d1", action: "rollback", outcome: "rollback_started", detail: null, rollbackExecutionId: "rb1", createdAt: new Date("2026-12-09T09:16:00Z") }]);
  db.watchService.findMany.mockResolvedValue([{ id: "svc", name: "web", environmentId: "env1" }]);
  db.watchMetricCheck.findMany.mockResolvedValue([{ id: "m1", name: "Error rate (renamed)" }]);
  db.environment.findMany.mockResolvedValue([]);
});

describe("readWatchVerification", () => {
  it("reads each comparison of this commit's deployments with what it compared, and Watch's actions", async () => {
    const v = await readWatchVerification("org", ["sha"], [{ id: "d1", environmentId: "env1" }], envName);
    expect(v.readable).toBe(true);
    expect(v.comparisons[0]).toMatchObject({ deployment: "d1", subject: "release", environment: "Production", service: "web", check: "Error rate", query: "sum(errors)", currentWindow: { from: "2026-12-09T09:04:00.000Z", to: "2026-12-09T09:15:00.000Z" }, verdict: "failing" });
    expect(v.actions[0]).toMatchObject({ outcome: "rollback_started", rollbackDeployment: "rb1", environment: "Production" });
  });

  it("before the migration, reads the rows without what they compared (windows not kept), never failing the pack", async () => {
    db.watchMetricResult.findMany.mockRejectedValueOnce(Object.assign(new Error("column"), { code: "P2022" })).mockResolvedValueOnce([row]);
    const v = await readWatchVerification("org", ["sha"], [{ id: "d1", environmentId: "env1" }], envName);
    expect(v.readable).toBe(true);
    expect(v.comparisons[0]).toMatchObject({ check: "Error rate (renamed)", query: null, currentWindow: null });
  });

  it("an unreadable table is unreadable, never 'no comparisons'", async () => {
    db.watchMetricResult.findMany.mockRejectedValue(new Error("down"));
    expect(await readWatchVerification("org", ["sha"], [{ id: "d1", environmentId: "env1" }], envName)).toEqual({ comparisons: [], actions: [], readable: false });
  });

  it("with no deployment and no canary of this commit there is nothing to read", async () => {
    expect(await readWatchVerification("org", ["sha"], [], envName)).toEqual({ comparisons: [], actions: [], readable: true });
    expect(db.watchMetricResult.findMany).not.toHaveBeenCalled();
  });
});
