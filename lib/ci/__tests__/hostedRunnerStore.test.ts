import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const auditRecord = vi.fn();
vi.mock("@/lib/audit/secureAudit", () => ({ record: (...a: unknown[]) => auditRecord(...a) }));
vi.mock("@/lib/hosting/agentRelease", () => ({ installCommand: () => "install" }));
const prisma = {
  hostedRunnerSetting: { findUnique: vi.fn(), findMany: vi.fn() },
  hostedRunnerMachine: { findMany: vi.fn(), findFirst: vi.fn() },
  hostedRunCharge: { findUnique: vi.fn(), findMany: vi.fn(), upsert: vi.fn(), aggregate: vi.fn(), count: vi.fn() },
  ciJob: { findFirst: vi.fn(), findMany: vi.fn(), count: vi.fn() },
};
vi.mock("@/lib/db", () => ({ prisma }));

const { startHostedRun, reconcileHostedRunners } = await import("../hostedRunnerStore");
const now = new Date("2026-12-12T10:00:00Z");
const pipeline = { steps: [{ name: "Test", run: "npm test", timeoutMinutes: 10 }] };
const job = { id: "job_1", owner: "acme", name: "app", pipeline, status: "queued", cancelRequested: false };
const setting = { organizationId: "org_1", enabled: true, speed: "standard", monthlyLimitCents: 2000, mode: "ask", updatedByUserId: "u_owner" };
const billing = { hold: vi.fn(), keepAlive: vi.fn(), settle: vi.fn(), release: vi.fn() };

beforeEach(() => {
  vi.clearAllMocks();
  prisma.hostedRunnerSetting.findUnique.mockResolvedValue(setting);
  prisma.ciJob.findFirst.mockResolvedValue(job);
  prisma.hostedRunCharge.findUnique.mockResolvedValue(null);
  prisma.hostedRunCharge.findMany.mockResolvedValue([]);
  prisma.hostedRunCharge.aggregate.mockResolvedValue({ _sum: { cents: 0, holdCents: 0 } });
  billing.hold.mockResolvedValue({ ok: true });
  billing.keepAlive.mockResolvedValue(new Set());
});

describe("a person starts a waiting run on V19's machine", () => {
  it("holds the most the run can cost and audits who started it", async () => {
    const r = await startHostedRun("org_1", "job_1", "u_dana", billing, now);
    expect(r).toMatchObject({ ok: true, holdCents: expect.any(Number) });
    expect(billing.hold).toHaveBeenCalledWith("org_1", "job_1", (r as { holdCents: number }).holdCents);
    expect(prisma.hostedRunCharge.upsert).toHaveBeenCalledWith(expect.objectContaining({ create: expect.objectContaining({ ciJobId: "job_1", status: "held" }) }));
    expect(auditRecord).toHaveBeenCalledWith(expect.objectContaining({ action: "hosted_runner.run_started", actorUserId: "u_dana", entityRef: "ci_job:job_1" }));
  });

  it("gives the balance refusal with its fix, recorded and audited", async () => {
    billing.hold.mockResolvedValue({ ok: false, error: "ai_credit_pool_exhausted" });
    const r = await startHostedRun("org_1", "job_1", "u_dana", billing, now);
    expect(r).toMatchObject({ ok: false, refusal: "balance_too_low", fix: "Add credit, or run it on your own server for free." });
    expect(prisma.hostedRunCharge.upsert).toHaveBeenCalledWith(expect.objectContaining({ update: expect.objectContaining({ status: "refused", reason: "balance_too_low" }) }));
    expect(auditRecord).toHaveBeenCalledWith(expect.objectContaining({ action: "hosted_runner.run_started", detail: expect.objectContaining({ refusal: "balance_too_low" }) }));
  });

  it("refuses when the monthly limit would be passed, before touching the balance", async () => {
    prisma.hostedRunCharge.aggregate.mockResolvedValue({ _sum: { cents: 1999, holdCents: 0 } });
    const r = await startHostedRun("org_1", "job_1", "u_dana", billing, now);
    expect(r).toMatchObject({ ok: false, refusal: "monthly_limit_reached" });
    expect(billing.hold).not.toHaveBeenCalled();
  });

  it("refuses while hosted runners are off, and for runs no longer waiting", async () => {
    prisma.hostedRunnerSetting.findUnique.mockResolvedValueOnce({ ...setting, enabled: false });
    await expect(startHostedRun("org_1", "job_1", "u_dana", billing, now)).resolves.toMatchObject({ ok: false, refusal: "hosted_runners_off" });
    prisma.ciJob.findFirst.mockResolvedValueOnce({ ...job, status: "running" });
    await expect(startHostedRun("org_1", "job_1", "u_dana", billing, now)).resolves.toMatchObject({ ok: false, refusal: "job_not_waiting" });
    prisma.ciJob.findFirst.mockResolvedValueOnce(null);
    await expect(startHostedRun("org_1", "job_other_ws", "u_dana", billing, now)).resolves.toMatchObject({ ok: false, refusal: "job_not_waiting" });
    expect(billing.hold).not.toHaveBeenCalled();
  });

  it("starting twice keeps the first hold", async () => {
    prisma.hostedRunCharge.findUnique.mockResolvedValue({ ciJobId: "job_1", status: "held", holdCents: 54, sentence: "s" });
    await expect(startHostedRun("org_1", "job_1", "u_dana", billing, now)).resolves.toEqual({ ok: true, holdCents: 54, sentence: "s" });
    expect(billing.hold).not.toHaveBeenCalled();
  });
});

describe("the cron and the mode", () => {
  const run = async (mode: string, rows: unknown[]) => {
    prisma.hostedRunnerSetting.findMany.mockResolvedValue([{ ...setting, mode }]);
    prisma.hostedRunnerMachine.findMany.mockResolvedValue([]);
    prisma.hostedRunnerMachine.findFirst.mockResolvedValue(null);
    prisma.ciJob.findMany.mockImplementation(async (q: { where: { status?: { in: string[] } } }) => (q.where.status?.in.includes("queued") ? [job] : []));
    prisma.hostedRunCharge.findMany.mockResolvedValue(rows);
    prisma.hostedRunCharge.count.mockResolvedValue(0);
    return reconcileHostedRunners({ machines: null, billing }, now);
  };

  it("in ask mode leaves runs nobody started unheld", async () => {
    const r = await run("ask", []);
    expect(r.held).toBe(0);
    expect(billing.hold).not.toHaveBeenCalled();
  });

  it("in ask mode takes a lapsed hold again for a run a person started", async () => {
    const r = await run("ask", [{ ciJobId: "job_1", status: "held", holdCents: 54 }]);
    expect(r.held).toBe(1);
    expect(billing.hold).toHaveBeenCalledWith("org_1", "job_1", 54);
  });

  it("in auto mode holds every waiting run", async () => {
    const r = await run("auto", []);
    expect(r.held).toBe(1);
  });
});
