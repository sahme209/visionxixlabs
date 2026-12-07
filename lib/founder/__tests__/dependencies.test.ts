import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { DEPENDENCIES, MAP_REVIEWED, dependencyBoard, type Dependency } from "../dependencies";

const base = (over: Partial<Dependency>): Dependency => ({ id: "x", name: "X", side: "runs_on", usedFor: "u", monthlyUsd: 0, costNote: "", risk: "low", stage: "vendor", next: "n", ...over });

describe("dependency map data", () => {
  it("has unique ids and every name is in the long-form repo doc", () => {
    expect(new Set(DEPENDENCIES.map((d) => d.id)).size).toBe(DEPENDENCIES.length);
    const doc = readFileSync("docs/product/dependency-map.md", "utf8");
    for (const d of DEPENDENCIES) expect(doc, d.name).toContain(d.name);
    expect(doc).toContain(`Last reviewed: ${MAP_REVIEWED}`);
  });

  it("names our own version for every item that is not staying with the vendor", () => {
    for (const d of DEPENDENCIES) if (d.stage !== "vendor") expect(d.ours, d.id).toBeTruthy();
    for (const d of DEPENDENCIES) if (d.due) expect(Number.isNaN(Date.parse(d.due.on)), d.id).toBe(false);
  });
});

describe("dependency links", () => {
  it("only links to pages that exist, each with its own words", () => {
    const linked = DEPENDENCIES.filter((d) => d.href);
    expect(linked.length).toBeGreaterThan(0);
    for (const d of linked) {
      expect(existsSync(`app${d.href}/page.tsx`), d.href).toBe(true);
      expect(d.hrefLabel, d.id).toBeTruthy();
    }
  });
});

describe("dependencyBoard", () => {
  const now = new Date("2026-12-07T15:00:00Z");

  it("puts past-due, then within 30 days, then needs-Samir, then high risk first", () => {
    const b = dependencyBoard([
      base({ id: "later", stage: "building" }),
      base({ id: "risk", stage: "planned", risk: "high" }),
      base({ id: "samir", needsSamir: true }),
      base({ id: "soon", stage: "building", due: { on: "2026-12-13", what: "check ends" } }),
      base({ id: "far", stage: "built", due: { on: "2027-04-05", what: "shutdown" } }),
      base({ id: "late", stage: "building", due: { on: "2026-12-01", what: "missed" } }),
      base({ id: "quiet" }),
    ], now, "2026-12-07");
    expect(b.moves.map((m) => [m.dep.id, m.urgency])).toEqual([
      ["late", "overdue"], ["soon", "soon"], ["samir", "samir"], ["risk", "risk"], ["far", "later"], ["later", "later"],
    ]);
    expect(b.moves.find((m) => m.dep.id === "soon")?.daysLeft).toBe(6);
  });

  it("sums known spend, counts unknown costs and own versions built", () => {
    const b = dependencyBoard([
      base({ id: "a", monthlyUsd: 18.3 }), base({ id: "b", monthlyUsd: 22, stage: "built", ours: "o" }),
      base({ id: "c", monthlyUsd: null, stage: "planned", ours: "o" }), base({ id: "d", side: "customers_connect", monthlyUsd: 999, stage: "promoted", ours: "o" }),
    ], now, "2026-12-07");
    expect(b.monthlyUsd).toBe(40.3);
    expect(b.unknownCosts).toBe(1);
    expect([b.ownBuilt, b.ownTotal]).toEqual([2, 3]);
  });

  it("marks the map stale once the monthly check is overdue", () => {
    expect(dependencyBoard([], now, "2026-11-06").stale).toBe(false);
    const stale = dependencyBoard([], now, "2026-11-01");
    expect([stale.stale, stale.reviewedDaysAgo]).toEqual([true, 36]);
  });

  it("puts the Vercel check and the Opsgenie window on today's real board", () => {
    const b = dependencyBoard(DEPENDENCIES, now);
    expect(b.moves[0].dep.id).toBe("vercel");
    expect(b.moves[0].urgency).toBe("soon");
    expect(b.stale).toBe(false);
  });
});
