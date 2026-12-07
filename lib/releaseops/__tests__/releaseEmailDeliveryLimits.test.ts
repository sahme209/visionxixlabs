import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  claim: vi.fn(async (args: { data: { userId: string } }): Promise<unknown> => ({ id: `d-${args.data.userId}` })),
  mark: vi.fn(async () => ({})),
  markMany: vi.fn(async (_args?: unknown): Promise<{ count: number }> => ({ count: 1 })),
  queue: vi.fn(async () => ({ count: 0 })),
}));
const people = Array.from({ length: 12 }, (_, i) => `u${i}`);
vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => ({ prisma: {
  releaseEmailSubscription: { findMany: async () => people.map((userId) => ({ userId, environmentId: "", events: ["deploy_failed"] })) },
  orgMembership: { findMany: async () => people.map((userId) => ({ userId, role: "admin" })) },
  user: { findMany: async () => people.map((id) => ({ id, email: `${id}@example.test` })) },
  releaseEmailDelivery: { create: db.claim, update: db.mark, updateMany: db.markMany, createMany: db.queue },
} }));

import { RELEASE_EMAIL_BUDGET_MS, RELEASE_EMAIL_CONCURRENCY, RELEASE_EMAIL_SEND_TIMEOUT_MS, sendReleaseEmails } from "../releaseEmailNotificationsServer";

const email = { subject: "s", text: "t", html: "h" };
const base = { organizationId: "org1", event: "deploy_failed" as const, environmentId: "env1", subjectId: "x1", email };

describe("sendReleaseEmails limits", () => {
  beforeEach(() => { vi.clearAllMocks(); vi.useRealTimers(); });

  it("mails a few people at a time, never more than the concurrency limit", async () => {
    let running = 0, peak = 0;
    const send = vi.fn(async () => { running++; peak = Math.max(peak, running); await new Promise((r) => setTimeout(r, 1)); running--; return true; });
    expect(await sendReleaseEmails({ ...base, send })).toEqual({ sent: 12, failed: 0 });
    expect(peak).toBeGreaterThan(1);
    expect(peak).toBeLessThanOrEqual(RELEASE_EMAIL_CONCURRENCY);
  });

  it("counts a mail provider call that never answers as failed instead of hanging", async () => {
    vi.useFakeTimers();
    const send = vi.fn((to: string) => (to.startsWith("u0@") ? new Promise<boolean>(() => undefined) : Promise.resolve(true)));
    const done = sendReleaseEmails({ ...base, send });
    await vi.advanceTimersByTimeAsync(RELEASE_EMAIL_SEND_TIMEOUT_MS + 1);
    expect(await done).toEqual({ sent: 11, failed: 1 });
    expect(db.mark).toHaveBeenCalledWith({ where: { id: "d-u0" }, data: { status: "failed" } });
  });

  it("starts no new batch once the time budget is spent, and queues the people it skipped for the retry job", async () => {
    let now = 0;
    const send = vi.fn(async () => { now += RELEASE_EMAIL_BUDGET_MS + 1; return true; });
    const result = await sendReleaseEmails({ ...base, send, clock: () => now });
    const skipped = 12 - RELEASE_EMAIL_CONCURRENCY;
    expect(result).toEqual({ sent: RELEASE_EMAIL_CONCURRENCY, failed: 0, queued: skipped });
    expect(db.claim).toHaveBeenCalledTimes(RELEASE_EMAIL_CONCURRENCY);
    const queuedRows = (db.queue.mock.calls[0] as unknown as [{ data: Array<{ userId: string; status: string }>; skipDuplicates: boolean }])[0];
    expect(queuedRows.skipDuplicates).toBe(true);
    expect(queuedRows.data.map((r) => r.userId)).toEqual(people.slice(RELEASE_EMAIL_CONCURRENCY));
    expect(new Set(queuedRows.data.map((r) => r.status))).toEqual(new Set(["queued"]));
  });

  it("on retry mails only the named people, and a second failure is final", async () => {
    // u1's row failed once; u2's row was queued; nobody else is retried.
    db.markMany.mockImplementation(async (args: unknown) => {
      const w = (args as { where: { userId: string; status: string } }).where;
      if (w.status === "failed") return { count: w.userId === "u1" ? 1 : 0 };
      if (w.status === "queued") return { count: w.userId === "u2" ? 1 : 0 };
      return { count: 1 };
    });
    const send = vi.fn(async (to: string) => !to.startsWith("u1@"));
    expect(await sendReleaseEmails({ ...base, send, retryUserIds: ["u1", "u2", "u3"] })).toEqual({ sent: 1, failed: 1 });
    expect(send).toHaveBeenCalledTimes(2);
    expect(db.claim).not.toHaveBeenCalled();
    expect(db.queue).not.toHaveBeenCalled();
    expect(db.markMany).toHaveBeenCalledWith({ where: { organizationId: "org1", userId: "u1", deliveryKey: "deploy_failed:x1", status: "sending" }, data: { status: "failed_final" } });
    expect(db.markMany).toHaveBeenCalledWith({ where: { organizationId: "org1", userId: "u2", deliveryKey: "deploy_failed:x1", status: "sending" }, data: { status: "sent" } });
  });
});
