import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  findMany: vi.fn(async (_args?: unknown) => [] as unknown[]),
  updateMany: vi.fn(async (_args?: unknown) => ({ count: 1 })),
}));
const send = vi.hoisted(() => vi.fn(async (_n?: unknown) => ({ ok: true, reason: undefined as string | undefined })));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => ({ prisma: { outboundNotificationRetry: { findMany: db.findMany, updateMany: db.updateMany } } }));
vi.mock("../outboundNotificationLane", () => ({ sendOutboundNotification: send }));

import { drainRetryQueue, RETRY_DRAIN_BUDGET_MS, RETRY_DRAIN_CONCURRENCY } from "../outboundRetryQueue";

const row = (id: string) => ({
  id, organizationId: "org1", dedupeKey: `k-${id}`, kind: "council_critical_signal", severity: "critical",
  headline: "h", body: "b", evidenceRefs: [], safeActionLabel: null, safeActionHref: null,
});
type Where = { where: { id?: string; status?: string } };

beforeEach(() => {
  vi.clearAllMocks();
  db.findMany.mockResolvedValue([]);
  db.updateMany.mockResolvedValue({ count: 1 });
  send.mockResolvedValue({ ok: true, reason: undefined });
});

describe("drainRetryQueue", () => {
  it("claims each row before sending and records the outcome only on its own claim", async () => {
    db.findMany.mockResolvedValue([row("a")]);
    const result = await drainRetryQueue({ limit: 50 });
    expect(result).toMatchObject({ total: 1, succeeded: 1, failedTerminal: 0, deferred: 0 });
    const calls = db.updateMany.mock.calls.map((c) => c[0] as Where & { data: { status: string } });
    expect(calls[1]).toMatchObject({ where: { id: "a", status: "pending" }, data: { status: "sending" } });
    expect(calls[2]).toMatchObject({ where: { id: "a", status: "sending" }, data: { status: "succeeded" } });
  });

  it("does not send a row another drain already claimed", async () => {
    db.findMany.mockResolvedValue([row("a")]);
    db.updateMany.mockResolvedValue({ count: 0 });
    const result = await drainRetryQueue({});
    expect(send).not.toHaveBeenCalled();
    expect(result.succeeded + result.failedTerminal).toBe(0);
  });

  it("closes rows stuck in sending without resending them", async () => {
    db.updateMany.mockImplementation(async (args?: unknown) => ((args as Where).where.status === "sending" && !(args as Where).where.id ? { count: 2 } : { count: 1 }));
    const result = await drainRetryQueue({});
    expect(result.interrupted).toBe(2);
    expect(db.updateMany.mock.calls[0][0]).toMatchObject({ data: { status: "failed_terminal", lastError: "interrupted_during_retry" } });
    expect(send).not.toHaveBeenCalled();
  });

  it("marks a row terminal when the send throws and keeps going", async () => {
    db.findMany.mockResolvedValue([row("a"), row("b")]);
    send.mockImplementationOnce(async () => { throw new Error("boom"); });
    const result = await drainRetryQueue({});
    expect(result).toMatchObject({ succeeded: 1, failedTerminal: 1 });
    expect(result.perRow.find((r) => r.status === "failed_terminal")?.reason).toContain("send_threw: boom");
  });

  it("sends a few at a time", async () => {
    db.findMany.mockResolvedValue(Array.from({ length: 12 }, (_, i) => row(`r${i}`)));
    let inFlight = 0, peak = 0;
    send.mockImplementation(async () => {
      inFlight++; peak = Math.max(peak, inFlight);
      await new Promise((r) => setTimeout(r, 1));
      inFlight--;
      return { ok: true, reason: undefined };
    });
    const result = await drainRetryQueue({});
    expect(result.succeeded).toBe(12);
    expect(peak).toBe(RETRY_DRAIN_CONCURRENCY);
  });

  it("stops starting new sends when the budget is spent and leaves the rest pending", async () => {
    db.findMany.mockResolvedValue(Array.from({ length: 12 }, (_, i) => row(`r${i}`)));
    let now = 1_000_000;
    send.mockImplementation(async () => { now += RETRY_DRAIN_BUDGET_MS; return { ok: true, reason: undefined }; });
    const result = await drainRetryQueue({ clock: () => now });
    expect(send).toHaveBeenCalledTimes(RETRY_DRAIN_CONCURRENCY);
    expect(result.deferred).toBe(12 - RETRY_DRAIN_CONCURRENCY);
  });
});
