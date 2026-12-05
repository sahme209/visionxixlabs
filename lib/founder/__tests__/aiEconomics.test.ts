import { describe, expect, it } from "vitest";
import { aiEconomics, type AiEvent } from "../aiEconomics";

const now = new Date("2026-12-05T12:00:00Z");
const ev = (org: string, at: string, costCents: number, billedCents: number, extra: Partial<AiEvent> = {}): AiEvent => ({ org, model: "gpt-x", at, costCents, billedCents, status: "settled", tokens: 1000, ...extra });

describe("aiEconomics", () => {
  const events = [
    ev("a", "2026-12-04T10:00:00Z", 100, 150), ev("a", "2026-12-03T10:00:00Z", 100, 150, { model: "claude-y", tokens: 4000 }),
    ev("b", "2026-12-02T10:00:00Z", 300, 0, { model: null, status: "pending" }),
    ev("c", "2026-12-01T10:00:00Z", 50, 40, { status: "failed" }),
    ev("a", "2026-10-20T10:00:00Z", 100, 200), ev("z", "2025-01-01T00:00:00Z", 999, 999),
  ];

  it("totals cost, charges and margin per period", () => {
    const ai = aiEconomics(events, now);
    expect(ai.last30).toEqual({ calls: 4, costCents: 550, billedCents: 340, marginPct: -62, workspaces: 3 });
    expect(ai.prev30).toEqual({ calls: 1, costCents: 100, billedCents: 200, marginPct: 50, workspaces: 1 });
    expect(ai.daily).toHaveLength(30);
    expect(ai.daily.find((d) => d.day === "2026-12-04")).toEqual({ day: "2026-12-04", costCents: 100, billedCents: 150 });
    expect(ai.unsettled).toEqual({ calls: 2, costCents: 350, failed: 1 });
  });

  it("breaks cost down by model with share and cost per 1k tokens", () => {
    const m = aiEconomics(events, now).byModel;
    expect(m.map((x) => x.model)).toEqual(["unrecorded", "gpt-x", "claude-y"]);
    expect(m[1]).toMatchObject({ calls: 2, costCents: 150, billedCents: 190, marginPct: 21, centsPer1kTokens: 75 });
    expect(m[2]).toMatchObject({ costShare: 0.182, centsPer1kTokens: 25 });
  });

  it("lists workspaces that cost more than they paid, biggest loss first, and top payers", () => {
    const ai = aiEconomics(events, now);
    expect(ai.losing.map((w) => [w.org, w.lossCents])).toEqual([["b", 300], ["c", 10]]);
    expect(ai.losing[0].marginPct).toBeNull();
    expect(ai.topSpenders[0]).toMatchObject({ org: "a", calls: 2, billedCents: 300, marginPct: 33, lossCents: 0 });
  });

  it("is empty but well-formed with no usage", () => {
    const ai = aiEconomics([], now);
    expect(ai.last30.marginPct).toBeNull();
    expect(ai.byModel).toEqual([]);
    expect(ai.losing).toEqual([]);
  });
});
