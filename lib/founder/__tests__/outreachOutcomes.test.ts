import { describe, expect, it } from "vitest";
import type { CustomerRow } from "../customerList";
import { outreachOutcome, outreachOutcomes } from "../outreachOutcomes";

const now = new Date("2026-12-06T12:00:00Z");
const ago = (d: number) => new Date(now.getTime() - d * 86_400_000).toISOString();
const row = (over: Partial<CustomerRow> = {}): CustomerRow => ({
  organizationId: "org_a", score: 80, band: "watch", reasons: [], paying: true, tier: "pro", lastActiveAt: ago(20),
  deployments30: 0, aiCalls30: 0, members: 2, createdAt: ago(200), planStatus: "active", paid12mCents: 50_000, ...over,
});

describe("what happened after a note", () => {
  it("counts a quiet account active again only when activity came after the note", () => {
    expect(outreachOutcome("quiet-paying", ago(5), row({ lastActiveAt: ago(2) }))).toBe("back");
    expect(outreachOutcome("quiet-paying", ago(5), row({ lastActiveAt: ago(20) }))).toBe("waiting");
  });
  it("judges a payment note by the plan", () => {
    expect(outreachOutcome("payment", ago(5), row({ planStatus: "past_due" }))).toBe("waiting");
    expect(outreachOutcome("payment", ago(5), row())).toBe("paid");
    expect(outreachOutcome("payment", ago(5), row({ paying: false, planStatus: "canceled" }))).toBe("lost");
  });
  it("counts a trial or prospect that now pays, and a cancellation withdrawn or carried out", () => {
    expect(outreachOutcome("trial", ago(5), row())).toBe("converted");
    expect(outreachOutcome("cancel", ago(5), row())).toBe("kept");
    expect(outreachOutcome("cancel", ago(5), row({ reasons: ["Set to cancel"] }))).toBe("waiting");
    expect(outreachOutcome("cancel", ago(5), row({ paying: false }))).toBe("lost");
  });
  it("treats a workspace that is gone from the records as lost", () => {
    expect(outreachOutcome("quiet", ago(5), undefined)).toBe("lost");
  });
  it("lists the last 30 days of notes newest first, with how many worked", () => {
    const log = { contacted: {
      a: { at: ago(3), by: "f", action: "quiet-paying" },
      b: { at: ago(10), by: "f", action: "payment" },
      old: { at: ago(40), by: "f", action: "quiet" },
    } };
    const o = outreachOutcomes(log, [row({ organizationId: "a", lastActiveAt: ago(1) }), row({ organizationId: "b", planStatus: "past_due" }), row({ organizationId: "old" })], now);
    expect(o.rows.map((r) => [r.organizationId, r.kind])).toEqual([["a", "back"], ["b", "waiting"]]);
    expect(o).toMatchObject({ notes: 2, worked: 1 });
  });
});
