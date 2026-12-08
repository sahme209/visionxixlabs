/* eslint-disable @typescript-eslint/no-explicit-any */
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const m = vi.hoisted(() => ({
  envs: vi.fn(async (): Promise<unknown[]> => []), lastRun: vi.fn(async (): Promise<unknown> => ({ id: "run_last" })),
  open: vi.fn(async (..._a: any[]): Promise<unknown[]> => []), create: vi.fn(async (..._a: any[]) => ({ count: 1 })), update: vi.fn(async (..._a: any[]) => ({ count: 1 })),
  pages: vi.fn(async (): Promise<unknown[]> => []),
  signals: vi.fn(async (): Promise<unknown[]> => []), budget: vi.fn(async (): Promise<unknown> => null), audit: vi.fn(async (..._a: any[]) => undefined),
}));
vi.mock("@/lib/db", () => ({ prisma: {
  environment: { findMany: m.envs }, deploymentExecution: { findFirst: m.lastRun },
  deploymentIncident: { findMany: m.open, createMany: m.create, updateMany: m.update }, onCallPage: { findMany: m.pages },
} }));
vi.mock("@/lib/watch/watchStore", () => ({ readWatchSignals: m.signals }));
vi.mock("@/lib/slo/sloSampleStore", () => ({ readErrorBudget: m.budget }));
vi.mock("@/lib/releaseops/auditEventResponder", () => ({ appendAuditEvent: (_r: unknown, input: unknown) => m.audit(input) }));

const { syncGuardPages, guardPageNoise, guardPagesEnabled, GUARD_REPORTER } = await import("../guardPagesServer");
const { guardIncidentId, guardIncidentKey } = await import("../guardPages");
const now = new Date("2026-12-08T14:00:00Z");
const env = { id: "env_p", organizationId: "org", slug: "production", name: "Production", tier: "prod", tags: ["guard:strict"] };

beforeEach(() => { vi.clearAllMocks(); m.envs.mockResolvedValue([env]); m.open.mockReset(); m.open.mockResolvedValue([]); m.signals.mockReset(); m.signals.mockResolvedValue([]); m.budget.mockReset(); m.budget.mockResolvedValue(null); });

describe("syncGuardPages", () => {
  it("opens an incident for a failing Watch service so On-call pages it", async () => {
    m.signals.mockResolvedValue([{ service: "API", verdict: "failing", reasons: ["Check down"], release: { executionId: "run_api" } }]);
    const r = await syncGuardPages(now);
    expect(r).toMatchObject({ environments: 1, opened: 1, resolved: 0 });
    const row = m.create.mock.calls[0][0].data[0];
    expect(row).toMatchObject({ organizationId: "org", releaseId: "run_api", severity: "high", status: "open", reportedByUserId: GUARD_REPORTER });
    expect(row.id).toMatch(/^grdinc_w/);
    expect(m.audit).toHaveBeenCalledWith(expect.objectContaining({ kind: "guard.incident_opened" }));
  });

  it("resolves its own incident on this environment when the signal clears, and leaves other environments alone", async () => {
    const mine = guardIncidentId(guardIncidentKey("env_p", "watch_failing", "API"), now);
    const other = guardIncidentId(guardIncidentKey("env_x", "watch_failing", "API"), now);
    m.open.mockImplementation(async (args: any) => (args.where.status.in.includes("open") ? [{ id: mine }, { id: other }] : []));
    m.signals.mockResolvedValue([{ service: "API", verdict: "healthy", reasons: [], release: null }]);
    const r = await syncGuardPages(now);
    expect(r.resolved).toBe(1);
    expect(m.update).toHaveBeenCalledTimes(1);
    expect(m.update.mock.calls[0][0]).toMatchObject({ where: { id: mine }, data: { status: "resolved" } });
  });

  it("a failed Watch read resolves nothing, and one environment's failure doesn't stop the others", async () => {
    const mine = guardIncidentId(guardIncidentKey("env_p", "watch_failing", "API"), now);
    m.open.mockImplementation(async (args: any) => (args.where.status.in.includes("open") ? [{ id: mine }] : []));
    m.signals.mockRejectedValue(new Error("db"));
    expect((await syncGuardPages(now)).resolved).toBe(0);
    m.envs.mockResolvedValue([env, { ...env, id: "env_q", tags: ["guard:strict"] }]);
    m.open.mockRejectedValueOnce(new Error("db")).mockResolvedValue([]);
    m.signals.mockResolvedValue([]);
    const r = await syncGuardPages(now);
    expect(r).toMatchObject({ environments: 1, failed: 1 });
  });

  it("doesn't reopen a still-firing signal a person closed recently", async () => {
    const closed = guardIncidentId(guardIncidentKey("env_p", "watch_failing", "API"), now);
    m.open.mockImplementation(async (args: any) => (args.where.status.in.includes("resolved") ? [{ id: closed }] : []));
    m.signals.mockResolvedValue([{ service: "API", verdict: "failing", reasons: [], release: null }]);
    expect((await syncGuardPages(now)).opened).toBe(0);
    m.open.mockResolvedValue([]);
  });

  it("skips environments whose guard is off", async () => {
    m.envs.mockResolvedValue([{ ...env, tier: "stage" }]);
    expect((await syncGuardPages(now)).environments).toBe(0);
  });

  it("a fast burn opens a high incident linked to the latest deploy", async () => {
    m.budget.mockResolvedValue({ evaluation: { fastBurning: ["API (V19 Watch)"], slowBurning: [] } });
    await syncGuardPages(now);
    expect(m.create.mock.calls[0][0].data[0]).toMatchObject({ releaseId: "run_last", severity: "high" });
  });
});

describe("guardPageNoise", () => {
  it("counts answered, closed-unanswered and open pages; null when unreadable", async () => {
    m.pages.mockResolvedValue([{ status: "resolved", acknowledgedAt: new Date() }, { status: "resolved", acknowledgedAt: null }, { status: "triggered", acknowledgedAt: null }]);
    expect(await guardPageNoise("org", now)).toEqual({ pages: 3, acknowledged: 1, closedUnanswered: 1, open: 1 });
    m.pages.mockRejectedValueOnce(new Error("db"));
    expect(await guardPageNoise("org", now)).toBeNull();
  });

  it("is on unless switched off", () => {
    expect(guardPagesEnabled({})).toBe(true);
    expect(guardPagesEnabled({ V19_GUARD_PAGES: "off" })).toBe(false);
  });
});
