/* eslint-disable @typescript-eslint/no-explicit-any */
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const m = vi.hoisted(() => ({
  envFind: vi.fn(), envUpdate: vi.fn(), envFindMany: vi.fn(async (): Promise<unknown[]> => []),
  watchServices: vi.fn(async (): Promise<unknown[]> => []), checkGroups: vi.fn(async (): Promise<unknown[]> => []), metricGroups: vi.fn(async (): Promise<unknown[]> => []),
  incidents: vi.fn(async (): Promise<unknown[]> => []), releases: vi.fn(async (): Promise<unknown[]> => []), runs: vi.fn(async (...args: any[]): Promise<unknown[]> => (args.length ? [] : [])),
  rotations: vi.fn(async (): Promise<unknown[]> => [{ participantUserIds: ["u1"] }]),
  signals: vi.fn(async (...args: any[]): Promise<unknown[]> => (args.length ? [] : [])), budget: vi.fn(async (): Promise<unknown> => null), coverage: vi.fn(async (): Promise<unknown> => null), audit: vi.fn(async (...args: unknown[]) => args.length >= 0),
}));
vi.mock("@/lib/db", () => ({ prisma: {
  environment: { findFirst: m.envFind, update: m.envUpdate, findMany: m.envFindMany },
  watchService: { findMany: m.watchServices }, watchCheck: { groupBy: m.checkGroups }, watchMetricCheck: { findMany: m.metricGroups },
  deploymentIncident: { findMany: m.incidents }, release: { findMany: m.releases },
  deploymentExecution: { findMany: m.runs }, onCallSchedule: { findMany: m.rotations },
} }));
vi.mock("@/lib/watch/watchStore", () => ({ readWatchSignals: m.signals }));
vi.mock("@/lib/slo/sloSampleStore", () => ({ readErrorBudget: m.budget }));
vi.mock("@/lib/onCall/onCallHttp", () => ({ readCoverage: m.coverage }));
vi.mock("@/lib/releaseops/auditEventResponder", () => ({ appendAuditEvent: (_r: unknown, input: unknown) => m.audit(input) }));

const { guardOverview, guardReport, setGuard } = await import("../guardServer");
const now = new Date("2026-12-08T12:00:00Z");
const env = { id: "env_p", organizationId: "org", slug: "production", name: "Production", tier: "prod", tags: ["guard:strict"] };

beforeEach(() => { vi.clearAllMocks(); });

describe("guardReport: metric checks count as watching (round 18)", () => {
  const service = [{ id: "s1", name: "API", repositoryFullName: "acme/api", rollbackMode: "rollback" }];
  const watched = async () => (await guardReport(env, null, now))!.rules.find((r) => r.rule === "watched")!;

  it("a service with only metric checks is watched, and the line says by what", async () => {
    m.watchServices.mockResolvedValue(service);
    m.checkGroups.mockResolvedValue([]);
    m.metricGroups.mockResolvedValue([{ serviceId: "s1" }, { serviceId: "s1" }]);
    const r = await watched();
    expect(r.status).toBe("met");
    expect(r.why).toBe("API is watched by 2 metric checks and will act on a failing release.");
    expect(m.metricGroups).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ enabled: true, organizationId: "org" }) }));
  });

  it("before the metric check table exists there are none; any other failure makes Watch unknown", async () => {
    m.watchServices.mockResolvedValue(service);
    m.checkGroups.mockResolvedValue([{ serviceId: "s1", _count: { _all: 1 } }]);
    m.metricGroups.mockRejectedValueOnce(Object.assign(new Error("missing"), { code: "P2021" }));
    expect((await watched()).status).toBe("met");
    m.metricGroups.mockRejectedValueOnce(new Error("connection reset"));
    expect((await watched()).status).toBe("unknown");
  });
});

describe("guardReport", () => {
  it("is null when the guard is off", async () => {
    expect(await guardReport({ ...env, tags: [] }, null, now)).toBeNull();
  });

  it("reads watch, proof, burn, incidents on this environment and on-call into one report", async () => {
    m.watchServices.mockResolvedValue([{ id: "s1", name: "API", repositoryFullName: "acme/api", rollbackMode: "rollback" }]);
    m.checkGroups.mockResolvedValue([{ serviceId: "s1", _count: { _all: 1 } }]);
    m.signals.mockImplementation(async (_o: unknown, filter: { environmentId?: string }) => filter.environmentId
      ? [{ serviceId: "s1", environmentId: "env_p", verdict: "healthy", release: null }]
      : [{ serviceId: "s2", environmentId: "env_s", verdict: "healthy", release: { commitSha: "abc" } }]);
    m.runs.mockImplementation(async (args: { where: { id?: unknown } }) => args.where.id ? [{ id: "run_other", environmentId: "env_s" }] : [{ environmentId: "env_s", completedAt: new Date(now.getTime() - 40 * 60_000) }]);
    m.envFindMany.mockResolvedValue([{ id: "env_s", name: "Staging", tier: "stage" }]);
    m.incidents.mockResolvedValue([{ title: "Staging is slow", severity: "high", releaseId: "run_other" }]);
    const r = await guardReport(env, { repositoryFullName: "acme/api", commitSha: "ABC" }, now);
    expect(r?.verdict).toBe("clear");
    expect(r?.rules.find((x) => x.rule === "proven_below")?.why).toContain("Staging for 40 minutes and Watch there says healthy");
  });

  it("an open serious incident on this environment breaks no-fire; a failed read is unknown", async () => {
    m.incidents.mockResolvedValue([{ title: "Checkout down", severity: "critical", releaseId: "run_here" }]);
    m.runs.mockResolvedValue([{ id: "run_here", environmentId: "env_p" }]);
    const r = await guardReport(env, null, now);
    expect(r?.rules.find((x) => x.rule === "no_fire")).toMatchObject({ status: "broken", why: expect.stringContaining("Checkout down") });
    m.rotations.mockRejectedValueOnce(new Error("db"));
    m.budget.mockResolvedValueOnce(undefined);
    const u = await guardReport(env, null, now);
    expect(u?.rules.find((x) => x.rule === "someone_on_call")?.status).toBe("unknown");
    expect(u?.rules.find((x) => x.rule === "no_fire")?.status).toBe("unknown");
    expect(u?.verdict).toBe("unknown");
  });
});

describe("guardReport with the coverage hold", () => {
  const held = { ...env, tags: ["guard:strict", "guard-coverage:on"] };
  it("is not read unless the hold is on", async () => {
    await guardReport(env, null, now);
    expect(m.coverage).not.toHaveBeenCalled();
  });
  it("a nobody stretch within a day breaks someone_on_call; late stretches don't; unreadable is unknown", async () => {
    const at = (h: number) => new Date(now.getTime() + h * 3_600_000).toISOString();
    m.coverage.mockResolvedValueOnce({ bySeverity: [{ gaps: [{ kind: "late", from: at(0), until: at(2) }, { kind: "nobody", from: at(3), until: at(6) }] }] });
    const r = await guardReport(held, null, now);
    expect(r?.rules.find((x) => x.rule === "someone_on_call")).toMatchObject({ status: "broken", why: expect.stringContaining("in 3 hours") });
    m.coverage.mockResolvedValueOnce({ bySeverity: [{ gaps: [{ kind: "late", from: at(0), until: at(2) }] }] });
    expect((await guardReport(held, null, now))?.rules.find((x) => x.rule === "someone_on_call")?.status).toBe("met");
    m.coverage.mockResolvedValueOnce(null);
    expect((await guardReport(held, null, now))?.rules.find((x) => x.rule === "someone_on_call")?.status).toBe("unknown");
  });
});

describe("guardOverview preview (round 13)", () => {
  it("is only built when asked, and previews switching on for an environment with the guard off", async () => {
    m.envFindMany.mockResolvedValue([{ ...env, tags: [] }]);
    m.watchServices.mockResolvedValue([]); m.incidents.mockResolvedValue([]);
    const plain = await guardOverview("org", now);
    expect(plain[0]).not.toHaveProperty("preview");
    const [row] = await guardOverview("org", now, { preview: true });
    expect(row.report).toBeNull();
    expect(row.preview).toMatchObject({ change: "switch_on", verdict: "blocked", line: expect.stringContaining("No V19 Watch service watches this environment.") });
    expect(m.envUpdate).not.toHaveBeenCalled();
    expect(m.audit).not.toHaveBeenCalled();
  });

  it("previews the coverage hold where the guard is on without it, and nothing where the hold is already on", async () => {
    m.envFindMany.mockResolvedValue([env, { ...env, id: "env_q", tags: ["guard:strict", "guard-coverage:on"] }]);
    m.coverage.mockResolvedValue({ bySeverity: [{ gaps: [{ kind: "nobody", from: "2026-12-08T13:00:00Z", until: "2026-12-08T17:00:00Z" }] }] });
    const [held, already] = await guardOverview("org", now, { preview: true });
    expect(held.preview).toMatchObject({ change: "coverage_hold", verdict: "blocked", line: expect.stringContaining("reach nobody in 1 hour") });
    expect(already.preview).toBeNull();
  });
});

describe("setGuard", () => {
  const ctx = { organizationId: "org", userId: "u1" };
  it("refuses non-production and bad soak times", async () => {
    m.envFind.mockResolvedValueOnce({ id: "e", slug: "staging", tier: "stage", tags: [] });
    expect(await setGuard(ctx, "e", { on: true })).toEqual({ ok: false, error: "not_production" });
    m.envFind.mockResolvedValueOnce({ id: "e", slug: "production", tier: "prod", tags: [] });
    expect(await setGuard(ctx, "e", { on: true, soakMinutes: 5 })).toEqual({ ok: false, error: "soak_invalid" });
    m.envFind.mockResolvedValueOnce(null);
    expect(await setGuard(ctx, "e", { on: true })).toEqual({ ok: false, error: "not_found" });
    expect(m.envUpdate).not.toHaveBeenCalled();
  });
  it("switches on, changes soak and switches off, auditing each", async () => {
    m.envFind.mockResolvedValueOnce({ id: "e", slug: "production", tier: "prod", tags: ["slo:99.9"] });
    await setGuard(ctx, "e", { on: true, soakMinutes: 60 });
    expect(m.envUpdate).toHaveBeenLastCalledWith({ where: { id: "e" }, data: { tags: ["slo:99.9", "guard:strict", "guard-soak:60"] } });
    expect(m.audit).toHaveBeenLastCalledWith(expect.objectContaining({ kind: "guard.switched_on" }));
    m.envFind.mockResolvedValueOnce({ id: "e", slug: "production", tier: "prod", tags: ["slo:99.9", "guard:strict", "guard-soak:60"] });
    await setGuard(ctx, "e", { on: true, soakMinutes: 30 });
    expect(m.audit).toHaveBeenLastCalledWith(expect.objectContaining({ kind: "guard.soak_changed", summary: expect.stringContaining("from 60 to 30") }));
    m.envFind.mockResolvedValueOnce({ id: "e", slug: "production", tier: "prod", tags: ["guard:strict"] });
    await setGuard(ctx, "e", { on: false });
    expect(m.envUpdate).toHaveBeenLastCalledWith({ where: { id: "e" }, data: { tags: [] } });
    expect(m.audit).toHaveBeenLastCalledWith(expect.objectContaining({ kind: "guard.switched_off", actorUserId: "u1" }));
  });
  it("gives an environment with no error budget a 99.9% target when the guard goes on", async () => {
    m.envFind.mockResolvedValueOnce({ id: "e", slug: "production", tier: "prod", tags: [] });
    await setGuard(ctx, "e", { on: true });
    expect(m.envUpdate).toHaveBeenLastCalledWith({ where: { id: "e" }, data: { tags: ["guard:strict", "slo:99.9"] } });
    expect(m.audit).toHaveBeenLastCalledWith(expect.objectContaining({ kind: "guard.switched_on", summary: expect.stringContaining("99.9% added") }));
  });
  it("turns the coverage hold on and off, auditing each; keeps it when the soak changes", async () => {
    m.envFind.mockResolvedValueOnce({ id: "e", slug: "production", tier: "prod", tags: ["guard:strict"] });
    await setGuard(ctx, "e", { on: true, coverageHold: true });
    expect(m.envUpdate).toHaveBeenLastCalledWith({ where: { id: "e" }, data: { tags: ["guard:strict", "guard-coverage:on"] } });
    expect(m.audit).toHaveBeenLastCalledWith(expect.objectContaining({ kind: "guard.coverage_hold_on" }));
    m.envFind.mockResolvedValueOnce({ id: "e", slug: "production", tier: "prod", tags: ["guard:strict", "guard-coverage:on"] });
    await setGuard(ctx, "e", { on: true, soakMinutes: 60 });
    expect(m.envUpdate).toHaveBeenLastCalledWith({ where: { id: "e" }, data: { tags: ["guard:strict", "guard-soak:60", "guard-coverage:on"] } });
    expect(m.audit).toHaveBeenLastCalledWith(expect.objectContaining({ kind: "guard.soak_changed" }));
    m.envFind.mockResolvedValueOnce({ id: "e", slug: "production", tier: "prod", tags: ["guard:strict", "guard-coverage:on"] });
    await setGuard(ctx, "e", { on: true, coverageHold: false });
    expect(m.audit).toHaveBeenLastCalledWith(expect.objectContaining({ kind: "guard.coverage_hold_off" }));
    m.envFind.mockResolvedValueOnce({ id: "e", slug: "production", tier: "prod", tags: ["guard:strict"] });
    expect(await setGuard(ctx, "e", { on: true, coverageHold: "yes" })).toEqual({ ok: false, error: "coverage_hold_invalid" });
  });
  it("does nothing when nothing changes", async () => {
    m.envFind.mockResolvedValueOnce({ id: "e", slug: "production", tier: "prod", tags: ["guard:strict"] });
    expect(await setGuard(ctx, "e", { on: true })).toEqual({ ok: true });
    expect(m.envUpdate).not.toHaveBeenCalled();
    expect(m.audit).not.toHaveBeenCalled();
  });
});
