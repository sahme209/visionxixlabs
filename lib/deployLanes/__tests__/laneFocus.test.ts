import { describe, expect, it } from "vitest";
import { freshness, holdGauge, orderEnvironments, STALE_AFTER_MS, whatNeedsYou } from "../laneFocus";
import type { BoardEnvironment } from "../lanePresentation";

type Entry = NonNullable<BoardEnvironment["holder"]>;

function entry(over: Partial<Entry> = {}): Entry {
  return { claimId: "c1", state: "active", source: "github_run", actorLabel: "@dana", repositoryFullName: "acme/api", ref: "main", runId: "77", provider: null, isRollback: false, position: null, minutes: 10, mine: false, ...over };
}

function env(over: Partial<BoardEnvironment> = {}): BoardEnvironment {
  return { environmentId: "e1", name: "Production", slug: "production", tier: "production", mode: "one_at_a_time", maxHoldMinutes: 60, needsApproval: false, holder: null, queue: [], running: [], overlap: false, sentence: "", ...over, holders: over.holders ?? (over.holder ? [over.holder] : []) };
}

describe("holdGauge", () => {
  it("measures a hold against the environment's limit", () => {
    const g = holdGauge(env({ holder: entry({ minutes: 30 }) }))!;
    expect(g.fraction).toBe(0.5);
    expect(g.tone).toBe("running");
    expect(g.words).toBe("30 min of 1 h used");
    expect(g.minutesLeft).toBe(30);
  });

  it("measures a V19 turn against its 15 minutes to start", () => {
    const g = holdGauge(env({ holder: entry({ state: "turn", source: "v19_deploy", minutes: 12 }) }))!;
    expect(g.limitMinutes).toBe(15);
    expect(g.tone).toBe("attention");
    expect(g.words).toBe("3 min left to start");
  });

  it("goes red at the limit and never past full", () => {
    const g = holdGauge(env({ holder: entry({ minutes: 90 }) }))!;
    expect(g.fraction).toBe(1);
    expect(g.tone).toBe("failed");
    expect(g.minutesLeft).toBe(0);
  });

  it("has nothing to measure without a holder or with the lane off", () => {
    expect(holdGauge(env())).toBeNull();
    expect(holdGauge(env({ mode: "off", holder: entry() }))).toBeNull();
  });
});

describe("whatNeedsYou", () => {
  it("is empty when nothing needs the viewer", () => {
    expect(whatNeedsYou({ canManage: true, environments: [env({ holder: entry({ minutes: 5 }) }), env({ environmentId: "e2" })] })).toEqual([]);
  });

  it("puts your turn first, then overlaps, then holds near the limit, then your place in line", () => {
    const items = whatNeedsYou({
      canManage: true,
      environments: [
        env({ environmentId: "line", name: "Staging", holder: entry({ claimId: "h1" }), queue: [entry({ claimId: "q1", state: "waiting", position: 2, mine: true })] }),
        env({ environmentId: "limit", name: "EU", holder: entry({ claimId: "h2", minutes: 50 }) }),
        env({ environmentId: "both", name: "Dev", mode: "off", overlap: true, running: [{ executionId: "x", repositoryFullName: "acme/a", ref: null, actorLabel: "@a", minutes: 1 }, { executionId: "y", repositoryFullName: "acme/b", ref: null, actorLabel: "@b", minutes: 2 }] }),
        env({ environmentId: "turn", holder: entry({ claimId: "h3", state: "turn", source: "v19_deploy", mine: true, minutes: 2 }) }),
      ],
    });
    expect(items.map((i) => i.kind)).toEqual(["your_turn", "overlap", "near_limit", "in_line"]);
    expect(items[0].title).toBe("Your turn on Production");
    expect(items[0].detail).toContain("13 min left to start");
    expect(items[1].detail).toContain("@a and @b are deploying together");
    expect(items[1].detail).toContain("consider one at a time");
    expect(items[2].title).toBe("EU hold is nearly up");
    expect(items[2].detail).toContain("has held it for 50 min of its 1 h");
    expect(items[3].title).toBe("You're 2nd in line for Staging");
  });

  it("offers release only to owners and admins, and only for someone else's hold", () => {
    const board = (canManage: boolean, mine: boolean) => whatNeedsYou({ canManage, environments: [env({ holder: entry({ minutes: 60, mine }) })] })[0];
    expect(board(true, false).releaseClaimId).toBe("c1");
    expect(board(true, false).tone).toBe("failed");
    expect(board(false, false).releaseClaimId).toBeNull();
    expect(board(true, true).releaseClaimId).toBeNull();
  });

  it("does not flag a turn that is merely waiting to start as a stuck hold", () => {
    const items = whatNeedsYou({ canManage: true, environments: [env({ holder: entry({ state: "turn", source: "v19_deploy", minutes: 14 }) })] });
    expect(items).toEqual([]);
  });
});

describe("orderEnvironments", () => {
  it("brings overlaps and your turn up and keeps quiet lanes last, in their original order", () => {
    const quietOff = env({ environmentId: "off", mode: "off" });
    const quietA = env({ environmentId: "a" });
    const busy = env({ environmentId: "busy", holder: entry({ minutes: 5 }) });
    const mineTurn = env({ environmentId: "turn", holder: entry({ state: "turn", source: "v19_deploy", mine: true }) });
    const overlap = env({ environmentId: "overlap", overlap: true });
    const quietB = env({ environmentId: "b" });
    expect(orderEnvironments([quietOff, quietA, busy, mineTurn, overlap, quietB]).map((e) => e.environmentId)).toEqual(["overlap", "turn", "busy", "a", "b", "off"]);
  });
});

describe("freshness", () => {
  const now = 1_000_000;
  it("says the board is live while reads succeed", () => {
    expect(freshness(now - 2_000, now, false)).toEqual({ stale: false, words: "Live · updated just now" });
    expect(freshness(now - 12_000, now, false).words).toBe("Live · updated 12 s ago");
  });
  it("warns once reads have stopped for too long", () => {
    const f = freshness(now - STALE_AFTER_MS - 1_000, now, true);
    expect(f.stale).toBe(true);
    expect(f.words).toBe("Last updated 36 s ago, trying again. What you see may be out of date.");
    expect(freshness(now - 5 * 60_000, now, false).words).toContain("Last updated 5 min ago");
  });
  it("is honest before the first read", () => {
    expect(freshness(null, now, false)).toEqual({ stale: false, words: "Reading…" });
    expect(freshness(null, now, true).stale).toBe(true);
  });
});
