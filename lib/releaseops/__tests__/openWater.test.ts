import { describe, expect, it } from "vitest";
import { OW_MAX_BANDS, buildOpenWater, type OwEnvironment } from "../openWater";

// Wed 9 Dec 2026, 14:40 UTC; the rail starts Sun 6 Dec 00:00 UTC and runs 7 days.
const NOW = new Date("2026-12-09T14:40:00Z");
const FROM = new Date("2026-12-06T00:00:00Z");
const prod: OwEnvironment = { id: "prod", name: "Production", changeWindowRuleJson: { weekdays: ["Mon", "Tue", "Wed", "Thu"], utcWindows: [{ start: "10:00", end: "18:00" }], freezes: [] } };
const dev: OwEnvironment = { id: "dev", name: "Development", changeWindowRuleJson: null };
const build = (environments: OwEnvironment[], extra: Partial<Parameters<typeof buildOpenWater>[0]> = {}) => buildOpenWater({ environments, now: NOW, from: FROM, width: 1000, timeZone: "UTC", ...extra });

describe("open water", () => {
  it("draws an always-open environment as one open stretch", () => {
    const [band] = build([dev]).bands;
    expect(band.segments).toHaveLength(1);
    expect(band.segments[0].state).toBe("open");
    expect(band.rule).toBe("Always open");
    expect(build([prod]).bands[0].rule).toBe("Mon to Thu, 10:00 to 18:00 UTC");
    expect(band.now).toBe("Open");
  });

  it("opens exactly the windows the rule names, at true width", () => {
    const scene = build([prod]);
    const open = scene.bands[0].segments.filter((s) => s.state === "open");
    expect(open.map((s) => s.from)).toEqual(["2026-12-07T10:00:00.000Z", "2026-12-08T10:00:00.000Z", "2026-12-09T10:00:00.000Z", "2026-12-10T10:00:00.000Z"]);
    const dayWidth = scene.days[0].w;
    for (const s of open) expect(s.x1 - s.x0).toBeCloseTo(dayWidth / 3, 4);
    expect(scene.bands[0].now).toBe("Open for 3 h 20 min more");
    expect(scene.headline).toBe("Every environment is open for changes");
  });

  it("lets a freeze win over an open window and says until when", () => {
    const frozen: OwEnvironment = { ...prod, changeWindowRuleJson: { weekdays: ["Mon", "Tue", "Wed", "Thu"], utcWindows: [{ start: "10:00", end: "18:00" }], freezes: [{ startUtc: "2026-12-09T13:15:00Z", endUtc: "2026-12-09T16:30:00Z", reason: "INC-510" }] } };
    const scene = build([frozen]);
    const [band] = scene.bands;
    const ice = band.segments.filter((s) => s.state === "frozen");
    expect(ice).toHaveLength(1);
    expect(ice[0]).toMatchObject({ from: "2026-12-09T13:15:00.000Z", to: "2026-12-09T16:30:00.000Z", reason: "INC-510" });
    expect(band.nowState).toBe("frozen");
    expect(band.now).toBe("Frozen for 1 h 50 min more: INC-510");
    expect(scene.headline).toBe("Production is frozen");
  });

  it("says when a closed environment opens next", () => {
    const scene = build([prod], { now: new Date("2026-12-09T20:00:00Z") });
    expect(scene.bands[0].nowState).toBe("closed");
    expect(scene.bands[0].now).toBe("Closed. Opens in 14 h");
    expect(scene.headline).toBe("Production is closed right now");
  });

  it("puts deploys and refusals where they happened and counts refusals by reason", () => {
    const scene = build([prod, dev], {
      deploys: [{ environmentId: "prod", at: "2026-12-07T10:30:00Z", label: "acme/web" }, { environmentId: "dev", at: "2026-12-08T03:00:00Z" }, { environmentId: "prod", at: "2026-11-01T10:00:00Z" }],
      refusals: [{ environmentId: "prod", at: "2026-12-07T08:36:00Z", reason: "outside_change_window" }, { environmentId: "prod", at: "2026-12-08T21:30:00Z", reason: "outside_change_window" }, { environmentId: "prod", at: "2026-12-09T13:40:00Z", reason: "deployment_freeze_active" }, { environmentId: "gone", at: "2026-12-09T13:40:00Z", reason: "deployment_freeze_active" }],
    });
    const [p, d] = scene.bands;
    expect(p.out).toBe(1);
    expect(p.refused).toBe(3);
    expect(d.out).toBe(1);
    const firstRefusal = p.marks.find((m) => m.kind === "refused");
    const firstOpen = p.segments.find((s) => s.state === "open");
    expect(firstRefusal && firstOpen && firstRefusal.x < firstOpen.x0).toBe(true);
    expect(scene.refusals).toEqual([{ reason: "outside_change_window", label: "Outside the change window", count: 2 }, { reason: "deployment_freeze_active", label: "During a freeze", count: 1 }]);
    expect(scene.refusedTotal).toBe(3);
    expect(scene.outTotal).toBe(2);
  });

  it("draws booked changes only when they are still ahead", () => {
    const scene = build([prod], { booked: [{ environmentId: "prod", at: "2026-12-10T10:00:00Z", label: "web 2026.50.1" }, { environmentId: "prod", at: "2026-12-08T10:00:00Z", label: "old" }] });
    const booked = scene.bands[0].marks.filter((m) => m.kind === "booked");
    expect(booked).toHaveLength(1);
    expect(booked[0].x).toBeGreaterThan(scene.nowX);
  });

  it("never draws a band it cannot read", () => {
    const [band] = build([{ id: "x", name: "Broken", changeWindowRuleJson: "nonsense" }]).bands;
    expect(band.unreadable).toBe(true);
    expect(band.segments).toHaveLength(0);
    expect(band.now).toBe("Deploys are refused until the rule is fixed");
  });

  it("caps the bands and says how many are left out", () => {
    const many = Array.from({ length: OW_MAX_BANDS + 2 }, (_, i) => ({ ...dev, id: `e${i}`, name: `Env ${i}` }));
    const scene = build(many);
    expect(scene.bands).toHaveLength(OW_MAX_BANDS);
    expect(scene.hidden).toBe(2);
  });

  it("marks today and keeps now inside the rail", () => {
    const scene = build([dev]);
    expect(scene.days.filter((d) => d.today)).toHaveLength(1);
    expect(scene.days[3].today).toBe(true);
    expect(scene.nowX).toBeGreaterThan(scene.x0);
    expect(scene.nowX).toBeLessThan(scene.x1);
  });
});
