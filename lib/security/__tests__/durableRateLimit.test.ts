import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/db", () => ({ prisma: {} }));
const memoryAllows = vi.fn((_key: string) => true);
vi.mock("@/lib/rateLimit", () => ({ checkRateLimit: (key: string) => memoryAllows(key) }));

import { LOGIN_LIMIT, allowAttempt, durableRateLimitKey } from "../durableRateLimit";

/** A fake that keeps one shared count per key, as Postgres does for every server instance. */
function sharedDb() {
  const counts = new Map<string, number>();
  return {
    counts,
    $queryRaw: vi.fn(async (_q: TemplateStringsArray, key: unknown) => {
      const next = (counts.get(String(key)) ?? 0) + 1;
      counts.set(String(key), next);
      return [{ count: next }];
    }),
  };
}

describe("durable attempt limiter", () => {
  beforeEach(() => memoryAllows.mockReset().mockReturnValue(true));

  it("refuses the attempt after the shared limit even when each instance's memory would allow it", async () => {
    const db = sharedDb();
    const results: boolean[] = [];
    for (let i = 0; i < LOGIN_LIMIT.max + 2; i++) results.push(await allowAttempt(LOGIN_LIMIT, "Owner@Example.test", db));
    expect(results.slice(0, LOGIN_LIMIT.max).every(Boolean)).toBe(true);
    expect(results.slice(LOGIN_LIMIT.max)).toEqual([false, false]);
  });

  it("stores a hash, never the email itself, and treats case and spacing as the same subject", async () => {
    const db = sharedDb();
    await allowAttempt(LOGIN_LIMIT, " Owner@Example.test ", db);
    const [key] = [...db.counts.keys()];
    expect(key).toMatch(/^[0-9a-f]{64}$/);
    expect(key).toBe(durableRateLimitKey("login", "owner@example.test"));
  });

  it("refuses without touching the database when the in-memory guard already refuses", async () => {
    const db = sharedDb();
    memoryAllows.mockReturnValue(false);
    expect(await allowAttempt(LOGIN_LIMIT, "a@example.test", db)).toBe(false);
    expect(db.$queryRaw).not.toHaveBeenCalled();
  });

  it("falls back to the in-memory decision when the database is unavailable", async () => {
    const db = { $queryRaw: vi.fn(async () => { throw new Error("relation does not exist"); }) };
    expect(await allowAttempt(LOGIN_LIMIT, "a@example.test", db)).toBe(true);
  });
});
