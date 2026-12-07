import { describe, expect, it } from "vitest";
import { buildOpenWater, owCloseUp, type OwEnvironment } from "../openWater";

const NOW = new Date("2026-12-09T14:40:00Z");
const FROM = new Date("2026-12-09T00:00:00Z");
const prod: OwEnvironment = { id: "prod", name: "Production", changeWindowRuleJson: null };

describe("open water: deploy calendar slots", () => {
  const scene = buildOpenWater({ environments: [prod], now: NOW, from: FROM, days: 7, width: 1000, timeZone: "UTC", booked: [
    { environmentId: "prod", at: "2026-12-10T13:00:00Z", until: "2026-12-10T15:00:00Z", label: "card-portal v3.2", id: "s1", by: "Dana Park", warn: "Overlaps Sam Lee." },
    { environmentId: "prod", at: "2026-12-09T14:00:00Z", until: "2026-12-09T15:00:00Z", label: "Running now", id: "s2" },
    { environmentId: "prod", at: "2026-12-09T09:00:00Z", until: "2026-12-09T10:00:00Z", label: "Over", id: "s3" },
  ] });
  const marks = scene.bands[0].marks;
  it("draws a slot as a bar from its start to its end, with who booked it and its warning", () => {
    const bar = marks.find((m) => m.id === "book:s1")!;
    expect(bar.x2! - bar.x).toBeCloseTo((2 / (7 * 24)) * (scene.x1 - scene.x0), 3);
    expect(bar.title).toContain("by Dana Park. Overlaps Sam Lee.");
    const close = owCloseUp(scene, "book:s1", NOW, "UTC")!;
    expect(close.title).toBe("card-portal v3.2 is booked for Production");
  });
  it("keeps a slot that is under way and drops one that is over", () => {
    expect(marks.map((m) => m.id).sort()).toEqual(["book:s1", "book:s2"]);
  });
});
