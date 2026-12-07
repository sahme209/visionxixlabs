import { describe, expect, it, vi } from "vitest";
import { appendSpoken, audioLevel, liveResults, orderedDelivery, shouldCutSegment, transcriptionContext } from "../../../desktop/src/lib/liveDictation";

const result = (transcript: string, isFinal: boolean) => Object.assign([{ transcript }], { isFinal });

describe("live voice typing", () => {
  it("separates finished phrases from the words still being recognised", () => {
    expect(liveResults({ resultIndex: 1, results: [result("old", true), result("ship the", true), result(" login page", false), result(" today", false)] }))
      .toEqual({ finals: ["ship the"], interim: "login page today" });
    expect(liveResults({ resultIndex: 0, results: [result("  ", false)] })).toEqual({ finals: [], interim: "" });
  });

  it("starts sentences with a capital, keeps a capital I and joins with one space", () => {
    expect(appendSpoken("", "deploy to staging")).toBe("Deploy to staging");
    expect(appendSpoken("Deploy to staging.", "then i'll check it")).toBe("Deploy to staging. Then I'll check it");
    expect(appendSpoken("Deploy", "to staging")).toBe("Deploy to staging");
    expect(appendSpoken("Use i.e. this", "and i think so")).toBe("Use i.e. this and I think so");
    expect(appendSpoken("Hi", "  ")).toBe("Hi");
  });

  it("turns a spoken new line or new paragraph into a break", () => {
    expect(appendSpoken("First point ", "new line")).toBe("First point\n");
    expect(appendSpoken("First point", "New paragraph.")).toBe("First point\n\n");
    expect(appendSpoken("First point\n", "second point")).toBe("First point\nSecond point");
    expect(appendSpoken("Ship the new line of products", "today")).toBe("Ship the new line of products today");
  });

  it("sends only the end of the draft as context, starting on a whole word", () => {
    expect(transcriptionContext("short draft")).toBe("short draft");
    const long = `${"word ".repeat(200)}end`;
    const context = transcriptionContext(long, 40);
    expect(context.length).toBeLessThanOrEqual(40);
    expect(context.startsWith("word")).toBe(true);
    expect(context.endsWith("end")).toBe(true);
  });

  it("cuts a segment after a pause that follows real speech, or at the length cap", () => {
    expect(shouldCutSegment({ elapsedMs: 3000, speechMs: 1500, quietMs: 700 })).toBe(true);
    expect(shouldCutSegment({ elapsedMs: 3000, speechMs: 1500, quietMs: 300 })).toBe(false);
    expect(shouldCutSegment({ elapsedMs: 3000, speechMs: 200, quietMs: 2000 })).toBe(false);
    expect(shouldCutSegment({ elapsedMs: 14_000, speechMs: 9000, quietMs: 0 })).toBe(true);
    expect(shouldCutSegment({ elapsedMs: 14_000, speechMs: 0, quietMs: 14_000 })).toBe(false);
  });

  it("measures silence as zero and a loud signal as high", () => {
    expect(audioLevel(new Uint8Array(64).fill(128))).toBe(0);
    expect(audioLevel(Uint8Array.from({ length: 64 }, (_, i) => (i % 2 ? 0 : 255)))).toBeGreaterThan(0.9);
    expect(audioLevel([])).toBe(0);
  });

  it("delivers segment text in the order spoken, even when a later one finishes first", () => {
    const deliver = vi.fn();
    const queue = orderedDelivery(deliver);
    const first = queue.reserve(), second = queue.reserve(), third = queue.reserve();
    third("three");
    second(null);
    expect(deliver).not.toHaveBeenCalled();
    expect(queue.pending()).toBe(3);
    first("one");
    first("again");
    expect(deliver.mock.calls.map(call => call[0])).toEqual(["one", "three"]);
    expect(queue.pending()).toBe(0);
  });
});
