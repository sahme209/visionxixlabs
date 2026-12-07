import { describe, expect, it } from "vitest";
import { RV_MAX_TASKS, buildReservoir, rvCloseUp, rvMoney, type RvDay } from "../reservoir";

const NOW = new Date("2026-12-06T12:00:00Z");
const allowance = { poolCents: 5000, includedRemainingCents: 3140, heldCents: 0 };
const days: RvDay[] = [
  { day: "2026-12-01", byTask: { "Agent builds": 120, Reviews: 60 } },
  { day: "2026-12-02", byTask: { "Agent builds": 240, Reviews: 90 } },
  { day: "2026-12-04", byTask: { "Agent builds": 190 } },
  { day: "2026-12-06", byTask: { "Agent builds": 285, Reviews: 60, Routines: 35 } },
];
const build = (extra: Partial<Parameters<typeof buildReservoir>[0]> = {}) => buildReservoir({ allowance, days, now: NOW, width: 1000, ...extra });

describe("reservoir", () => {
  it("ends the line at what is left now and only ever goes down", () => {
    const scene = build();
    expect(scene.line.at(-1)).toEqual(scene.now);
    for (let i = 1; i < scene.line.length; i += 1) {
      expect(scene.line[i].y).toBeGreaterThanOrEqual(scene.line[i - 1].y);
      expect(scene.line[i].x).toBeGreaterThan(scene.line[i - 1].x);
    }
    expect(scene.spentCents).toBe(1080);
    expect(scene.headline).toBe("$31.40 of AI allowance left this month");
  });

  it("keeps a day with no spend flat", () => {
    const scene = build();
    // line[0] is the 1st at 00:00; line[2] is the end of the 2nd, line[3] the end of the 3rd (nothing spent).
    expect(scene.line[3].y).toBeCloseTo(scene.line[2].y, 6);
    expect(scene.bars.map((b) => b.totalCents)).toEqual([180, 330, 190, 380]);
  });

  it("carries the recent pace forward to the day it runs out", () => {
    const scene = build({ allowance: { ...allowance, includedRemainingCents: 900 } });
    expect(scene.projection?.runsOut).toBe(true);
    expect(scene.projection?.y).toBe(scene.yBase);
    expect(scene.projection?.x).toBeGreaterThan(scene.now.x);
    expect(scene.sub).toMatch(/^At the pace of the last days it runs out about \d+ Dec\.$/);
  });

  it("says it lasts the month when the pace never reaches zero before the reset", () => {
    const scene = build({ allowance: { ...allowance, includedRemainingCents: 500_000, poolCents: 600_000 } });
    expect(scene.projection?.runsOut).toBe(false);
    expect(scene.projection?.x).toBeCloseTo(scene.x1, 4);
    expect(scene.sub).toContain("lasts the month");
  });

  it("draws no pace line when nothing was spent or nothing is left", () => {
    expect(build({ days: [] }).projection).toBeNull();
    expect(build({ days: [] }).sub).toBe("Nothing has been spent yet this month.");
    const empty = build({ allowance: { ...allowance, includedRemainingCents: 0 } });
    expect(empty.projection).toBeNull();
    expect(empty.headline).toBe("This month's AI allowance is used up");
  });

  it("ignores other months and days that have not happened", () => {
    const scene = build({ days: [...days, { day: "2026-11-30", byTask: { Old: 999 } }, { day: "2026-12-20", byTask: { Future: 999 } }] });
    expect(scene.spentCents).toBe(1080);
    expect(scene.tasks.map((t) => t.task)).not.toContain("Old");
  });

  it("names the biggest tasks and folds the rest together", () => {
    const many: RvDay[] = [{ day: "2026-12-03", byTask: { A: 50, B: 40, C: 30, D: 20, E: 10, F: 5 } }];
    const scene = build({ days: many });
    expect(scene.tasks).toHaveLength(RV_MAX_TASKS);
    expect(scene.tasks.map((t) => t.task)).toEqual(["A", "B", "C", "Everything else"]);
    expect(scene.tasks.at(-1)?.cents).toBe(35);
    expect(scene.bars[0].parts.reduce((sum, p) => sum + p.cents, 0)).toBe(155);
  });

  it("formats money", () => {
    expect(rvMoney(3140)).toBe("$31.40");
    expect(rvMoney(123456)).toBe("$1,234.56");
  });

  it("opens one day: first, busiest and last moments in UTC, and what it went on", () => {
    const rich: RvDay[] = [...days.slice(0, 3), { day: "2026-12-06", byTask: { "Agent builds": 285, Reviews: 60, Routines: 35 }, calls: 41, firstAt: "2026-12-06T06:02:11Z", lastAt: "2026-12-06T11:44:03Z", byHour: { "06": 40, "09": 210, "11": 130 } }];
    const scene = build({ days: rich });
    const bar = scene.bars.at(-1);
    expect(bar?.id).toBe("day:2026-12-06");
    const cu = rvCloseUp(scene, bar?.id as string, NOW);
    expect(cu?.title).toBe("6 Dec · $3.80 spent");
    expect(cu?.steps.map((s) => [s.time, s.label])).toEqual([["06:02:11", "First AI call"], ["09:00:00", "Busiest hour starts: $2.10 in 09:00 to 10:00"], ["11:44:03", "Latest AI call so far"]]);
    expect(cu?.facts.slice(0, 4)).toEqual([{ label: "AI calls", value: "41" }, { label: "Left at the start", value: "$35.20" }, { label: "Left now", value: "$31.40" }, { label: "Agent builds", value: "$2.85" }]);
  });

  it("a day read without its moments opens with the split only, never a made-up time", () => {
    const scene = build();
    const cu = rvCloseUp(scene, "day:2026-12-02", NOW);
    expect(cu?.steps).toEqual([]);
    expect(cu?.facts.map((f) => f.label)).toEqual(["Left at the start", "Left at the end", "Agent builds", "Reviews", "Times"]);
    expect(rvCloseUp(scene, "day:2026-12-03", NOW)).toBeNull();
  });
});
