import { describe, it, expect, vi } from "vitest";
import { runDigestSweep, DIGESTS_AT_ONCE, type DigestOutcome } from "../dailyDigestSweep";

const ids = (n: number) => Array.from({ length: n }, (_, i) => `ws_${i}`);
const ok: DigestOutcome = { digested: true, slack: "none" };

describe("runDigestSweep", () => {
  it("one workspace failing never stops the others", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const result = await runDigestSweep(
      ids(7),
      async (id) => {
        if (id === "ws_2") throw new Error("boom");
        return id === "ws_4" ? { digested: true, slack: "sent" } : id === "ws_5" ? { digested: true, slack: "failed" } : ok;
      },
      { budgetMs: 60_000 },
    );
    warn.mockRestore();
    expect(result).toEqual({ workspaces: 7, digested: 6, failed: 1, slackNotified: 1, slackFailed: 1, deferred: 0 });
  });

  it(`runs at most ${DIGESTS_AT_ONCE} workspaces at once`, async () => {
    let running = 0;
    let peak = 0;
    await runDigestSweep(
      ids(12),
      async () => {
        running += 1;
        peak = Math.max(peak, running);
        await new Promise((r) => setTimeout(r, 1));
        running -= 1;
        return ok;
      },
      { budgetMs: 60_000 },
    );
    expect(peak).toBeGreaterThan(1);
    expect(peak).toBeLessThanOrEqual(DIGESTS_AT_ONCE);
  });

  it("stops at the budget and counts the workspaces left for tomorrow", async () => {
    let now = 0;
    const seen: string[] = [];
    const result = await runDigestSweep(
      ids(12),
      async (id) => {
        seen.push(id);
        now += 20_000;
        return ok;
      },
      { budgetMs: 100_000, clock: () => now },
    );
    // First chunk of 5 spends 100 s; the remaining 7 wait.
    expect(seen).toHaveLength(5);
    expect(result.digested).toBe(5);
    expect(result.deferred).toBe(7);
  });

  it("shuffles the order so the same workspaces aren't always left out", async () => {
    const seen: string[] = [];
    await runDigestSweep(
      ids(6),
      async (id) => {
        seen.push(id);
        return ok;
      },
      { budgetMs: 60_000, random: () => 0 },
    );
    expect(seen).not.toEqual(ids(6));
    expect([...seen].sort()).toEqual([...ids(6)].sort());
  });
});
