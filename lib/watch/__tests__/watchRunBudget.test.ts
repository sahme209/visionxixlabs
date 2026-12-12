import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  watchCheck: { findMany: vi.fn(), updateMany: vi.fn(), update: vi.fn() },
  watchService: { findMany: vi.fn() },
  watchSample: { create: vi.fn(), deleteMany: vi.fn(), findMany: vi.fn() },
  watchTrigger: { findUnique: vi.fn(), create: vi.fn(), update: vi.fn() },
  deploymentExecution: { findMany: vi.fn(), findFirst: vi.fn() },
  watchMetricCheck: { findMany: vi.fn(async () => []), updateMany: vi.fn(), update: vi.fn() },
  watchCheckRule: { findMany: vi.fn(async () => [] as unknown[]) },
  watchMetricResult: { findMany: vi.fn(async () => []), create: vi.fn(), deleteMany: vi.fn(async () => ({ count: 0 })) },
}));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => ({ prisma: db }));
vi.mock("@/lib/releaseops/auditEventResponder", () => ({ appendAuditEvent: vi.fn() }));
vi.mock("@/lib/webhooks/dispatchWebhookEvent", () => ({ dispatchWebhookEvent: vi.fn() }));

import * as store from "../watchStore";
import type { Prober } from "../watchProbe";

const check = (id: string) => ({ id, serviceId: "svc", organizationId: "org", enabled: true, lastRunAt: null, intervalMinutes: 5, url: "https://x.test", method: "GET", timeoutMs: 1000, mustContain: null, expectStatusMin: 200, expectStatusMax: 299, lastOk: null });
const probe: Prober = vi.fn(async () => ({ kind: "response" as const, status: 200, latencyMs: 5, body: "" }));
const rollback = vi.fn();

beforeEach(() => {
  vi.clearAllMocks();
  db.watchService.findMany.mockResolvedValue([]); // no service rows: checks are skipped, nothing to judge
  db.watchCheck.updateMany.mockResolvedValue({ count: 1 });
  db.watchSample.deleteMany.mockResolvedValue({ count: 0 });
});

describe("runWatch time budget", () => {
  it("stops starting new batches once the probe budget is spent", async () => {
    db.watchCheck.findMany.mockResolvedValue(Array.from({ length: 25 }, (_, i) => check(`c${i}`)));
    let t = 0;
    const seen: number[] = [];
    const clock = () => { seen.push(t); const v = t; t += store.WATCH_PROBE_BUDGET_MS; return v; };
    await store.runWatch({ probe, rollback, clock }, new Date());
    // start, batch 1 check (0 elapsed), batch 2 check (over budget) → stop, then the metric pass is skipped (over budget)
    expect(seen.length).toBe(4);
    expect(db.watchMetricCheck.findMany).not.toHaveBeenCalled();
  });

  it("finishes the run when one check's sample can't be saved", async () => {
    db.watchCheck.findMany.mockResolvedValue([check("a"), check("b")]);
    db.watchService.findMany.mockResolvedValue([{ id: "svc", organizationId: "org", environmentId: "env", repositoryFullName: "acme/app", name: "App", rollbackMode: "notify", windowMinutes: 30, rollbackUserId: null }]);
    db.watchSample.create.mockRejectedValueOnce(new Error("db hiccup")).mockResolvedValue({});
    db.watchCheck.update.mockResolvedValue({});
    await expect(store.runWatch({ probe, rollback }, new Date())).resolves.toMatchObject({ pruned: 0 });
  });

  it("runs no check while its deeper rules can't be read, rather than run it without them", async () => {
    db.watchCheck.findMany.mockResolvedValueOnce([check("a"), check("b")]);
    db.watchCheckRule.findMany.mockRejectedValueOnce(new Error("connection reset"));
    await expect(store.runWatch({ probe, rollback }, new Date())).resolves.toMatchObject({ ran: 0 });
    expect(db.watchCheck.updateMany).not.toHaveBeenCalled();
  });

  it("treats a rules table that isn't installed yet as no rules", async () => {
    db.watchService.findMany.mockResolvedValueOnce([{ id: "svc", organizationId: "org", environmentId: "env", repositoryFullName: "a/b", name: "S" }]);
    db.watchCheck.findMany.mockResolvedValueOnce([check("a")]);
    db.watchCheckRule.findMany.mockRejectedValueOnce(Object.assign(new Error("missing"), { code: "P2021" }));
    db.deploymentExecution.findMany.mockResolvedValue([]);
    db.watchSample.findMany.mockResolvedValue([]);
    await expect(store.runWatch({ probe, rollback }, new Date())).resolves.toMatchObject({ ran: 1 });
  });
});
