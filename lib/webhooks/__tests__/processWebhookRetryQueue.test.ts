// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
const m = vi.hoisted(() => ({ findMany: vi.fn(), updateMany: vi.fn(), deliver: vi.fn(), audit: vi.fn() }));
vi.mock("@/lib/db", () => ({ prisma: { webhookDelivery: { findMany: m.findMany, updateMany: m.updateMany } } }));
vi.mock("@/lib/audit/secureAudit", () => ({ record: m.audit }));
vi.mock("../deliverWebhook", () => ({ deliverWebhookDelivery: m.deliver }));
import { fairShare, processWebhookRetryQueue, STALE_CLAIM_MS } from "../processWebhookRetryQueue";

const rows = (n: number, endpointId = "e1") => Array.from({ length: n }, (_, i) => ({ id: `${endpointId}-${i}`, endpointId }));
const ok = (id: string) => ({ deliveryId: id, outcomeKind: "delivered", retryable: false, nextAttemptAt: null, finalDeadletter: false });

beforeEach(() => {
  vi.clearAllMocks();
  m.updateMany.mockResolvedValue({ count: 0 });
});

describe("fairShare", () => {
  it("caps rows per endpoint and keeps order", () => {
    const picked = fairShare([...rows(15, "a"), ...rows(3, "b")], 50);
    expect(picked.filter((r) => r.endpointId === "a")).toHaveLength(10);
    expect(picked.filter((r) => r.endpointId === "b")).toHaveLength(3);
    expect(picked[0].id).toBe("a-0");
  });
  it("stops at the batch limit", () => {
    expect(fairShare(rows(8, "a").concat(rows(8, "b")), 5)).toHaveLength(5);
  });
});

describe("processWebhookRetryQueue", () => {
  it("puts rows stuck in delivering back in the queue", async () => {
    const now = new Date("2026-12-07T00:00:00Z");
    m.updateMany.mockResolvedValue({ count: 2 });
    m.findMany.mockResolvedValue([]);
    const r = await processWebhookRetryQueue({ now });
    expect(r.recoveredStale).toBe(2);
    expect(m.updateMany).toHaveBeenCalledWith({
      where: { status: "delivering", attemptedAt: { lt: new Date(now.getTime() - STALE_CLAIM_MS) } },
      data: { status: "queued", nextAttemptAt: now },
    });
  });

  it("runs deliveries in parallel up to the concurrency limit", async () => {
    m.findMany.mockResolvedValue([...rows(5, "a"), ...rows(5, "b")]);
    let inFlight = 0;
    let peak = 0;
    m.deliver.mockImplementation(async (id: string) => {
      inFlight++; peak = Math.max(peak, inFlight);
      await new Promise((r) => setTimeout(r, 5));
      inFlight--;
      return ok(id);
    });
    const r = await processWebhookRetryQueue({ concurrency: 4 });
    expect(r.delivered).toBe(10);
    expect(peak).toBe(4);
  });

  it("stops starting new deliveries once the time budget is spent", async () => {
    m.findMany.mockResolvedValue(rows(6, "a").concat(rows(6, "b")));
    let t = 0;
    m.deliver.mockImplementation(async (id: string) => { t += 1_000; return ok(id); });
    const r = await processWebhookRetryQueue({ concurrency: 1, timeBudgetMs: 3_000, clock: () => t });
    expect(r.attempted).toBe(3);
    expect(r.deferredForTime).toBe(9);
  });

  it("keeps going when one delivery throws and does not count held rows as failures", async () => {
    m.findMany.mockResolvedValue(rows(3));
    m.deliver
      .mockRejectedValueOnce(new Error("db down"))
      .mockResolvedValueOnce({ deliveryId: "x", outcomeKind: "governance_coverage_unavailable", retryable: true, nextAttemptAt: null, finalDeadletter: false })
      .mockResolvedValueOnce(ok("y"));
    const r = await processWebhookRetryQueue({ concurrency: 1 });
    expect(r).toMatchObject({ attempted: 3, delivered: 1, rescheduled: 0, deadlettered: 0 });
  });
});
