import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  create: vi.fn(async (_a?: unknown) => ({ id: "run1" })),
  update: vi.fn(async (_a?: unknown) => ({})),
  deleteMany: vi.fn(async (_a?: unknown) => ({ count: 0 })),
}));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => ({ prisma: { engineJobRun: db } }));

import { outcomeOf, withEngineRun } from "../engineRun.server";

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const req = (auth?: string) => new Request("https://visionxixlabs.com/api/x", { headers: auth ? { authorization: auth } : {} });
const updateData = () => (db.update.mock.calls[0][0] as { data: Record<string, unknown> }).data;

beforeEach(() => { vi.clearAllMocks(); process.env.CRON_SECRET = "cron-test"; });

describe("withEngineRun", () => {
  it("records a run that finished fine, with its own summary, and returns the response unchanged", async () => {
    let t = 1_000;
    const res = json({ ok: true, data: { summary: "Drained 3 rows" } });
    const wrapped = withEngineRun("/api/cron/webhook-queue", async (_r: Request) => { t += 250; return res; }, { clock: () => t, random: () => 1 });
    expect(await wrapped(req())).toBe(res);
    expect(db.create).toHaveBeenCalledWith(expect.objectContaining({ data: { job: "/api/cron/webhook-queue", startedAt: new Date(1_000) } }));
    expect(updateData()).toMatchObject({ outcome: "ok", httpStatus: 200, durationMs: 250, note: "Drained 3 rows" });
    expect(db.deleteMany).not.toHaveBeenCalled();
  });

  it("records ok: false and error statuses as failures", async () => {
    await withEngineRun("/api/cron/a", async (_r: Request) => json({ ok: false, error: { code: "cron.not_configured" } }), { random: () => 1 })(req());
    expect(updateData()).toMatchObject({ outcome: "failed", note: "cron.not_configured" });
    vi.clearAllMocks();
    await withEngineRun("/api/cron/a", async (_r: Request) => new Response("boom", { status: 500 }), { random: () => 1 })(req());
    expect(updateData()).toMatchObject({ outcome: "failed", httpStatus: 500, note: "HTTP 500" });
  });

  it("records a thrown handler as failed and rethrows it", async () => {
    const wrapped = withEngineRun("/api/cron/a", async (_r: Request): Promise<Response> => { throw new Error("db down"); }, { random: () => 1 });
    await expect(wrapped(req())).rejects.toThrow("db down");
    expect(updateData()).toMatchObject({ outcome: "failed", note: "db down" });
  });

  it("does not record unauthorized calls outside /api/cron", async () => {
    const handler = vi.fn(async (_r: Request) => new Response("no", { status: 401 }));
    await withEngineRun("/api/notifications/cron-drain-retries", handler)(req("Bearer wrong"));
    expect(handler).toHaveBeenCalledOnce();
    expect(db.create).not.toHaveBeenCalled();
    await withEngineRun("/api/notifications/cron-drain-retries", async (_r: Request) => json({ ok: true }), { random: () => 1 })(req("Bearer cron-test"));
    expect(db.create).toHaveBeenCalledOnce();
  });

  it("still answers when the run table can't be written", async () => {
    db.create.mockRejectedValueOnce(new Error("relation does not exist"));
    const res = json({ ok: true });
    expect(await withEngineRun("/api/cron/a", async (_r: Request) => res)(req())).toBe(res);
    expect(db.update).not.toHaveBeenCalled();
  });

  it("now and then clears runs older than 14 days", async () => {
    await withEngineRun("/api/cron/a", async (_r: Request) => json({ ok: true }), { clock: () => 20 * 86_400_000, random: () => 0 })(req());
    expect(db.deleteMany).toHaveBeenCalledWith({ where: { startedAt: { lt: new Date(6 * 86_400_000) } } });
  });
});

describe("outcomeOf", () => {
  it("treats non-JSON success as ok", async () => {
    expect(await outcomeOf(new Response("fine"))).toEqual({ outcome: "ok", note: null });
  });

  it("marks a run that did nothing as idle, keeping its reason", async () => {
    expect(await outcomeOf(json({ ok: true, data: { ran: false, summary: "No tenants registered. Set AUTONOMY_SCHEDULER_TENANTS.", outcomes: [] } })))
      .toEqual({ outcome: "ok", note: "Idle: No tenants registered. Set AUTONOMY_SCHEDULER_TENANTS." });
    expect(await outcomeOf(json({ ok: true, skipped: "live_truth_off" }))).toEqual({ outcome: "ok", note: "Idle: live_truth_off" });
    expect(await outcomeOf(json({ ok: true, data: { ran: true, summary: "Sent 2" } }))).toEqual({ outcome: "ok", note: "Sent 2" });
    // A count or list named "skipped" is not the job saying it did nothing.
    expect(await outcomeOf(json({ ok: true, data: { skipped: 3, summary: "ran" } }))).toEqual({ outcome: "ok", note: "ran" });
    // A job that failed is still failed, whatever else it says.
    expect(await outcomeOf(json({ ok: false, ran: false, reason: "db_down" }))).toEqual({ outcome: "failed", note: "db_down" });
  });
});
