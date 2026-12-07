import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  claim: vi.fn(async (args: { data: { userId: string } }): Promise<unknown> => ({ id: `d-${args.data.userId}` })),
  mark: vi.fn(async () => ({})),
}));
const people = Array.from({ length: 12 }, (_, i) => `u${i}`);
vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => ({ prisma: {
  releaseEmailSubscription: { findMany: async () => people.map((userId) => ({ userId, environmentId: "", events: ["deploy_failed"] })) },
  orgMembership: { findMany: async () => people.map((userId) => ({ userId, role: "admin" })) },
  user: { findMany: async () => people.map((id) => ({ id, email: `${id}@example.test` })) },
  releaseEmailDelivery: { create: db.claim, update: db.mark },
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

  it("starts no new batch once the time budget is spent, and never claims the people it skipped", async () => {
    let now = 0;
    const send = vi.fn(async () => { now += RELEASE_EMAIL_BUDGET_MS + 1; return true; });
    const result = await sendReleaseEmails({ ...base, send, clock: () => now });
    expect(result).toEqual({ sent: RELEASE_EMAIL_CONCURRENCY, failed: 0 });
    expect(db.claim).toHaveBeenCalledTimes(RELEASE_EMAIL_CONCURRENCY);
  });
});
