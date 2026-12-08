import { describe, expect, it } from "vitest";
import { OW_MAX_BANDS, OW_MAX_STEPS, buildOpenWater, owBookable, owCloseUp, type OwEnvironment } from "../openWater";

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

  it("opens one deploy to the second, with who started it and what the gate said then", () => {
    const scene = build([prod], { deploys: [{ environmentId: "prod", at: "2026-12-08T15:10:42Z", label: "acme/api", id: "dep_1", startedAt: "2026-12-08T15:06:05Z", by: "Dana Park", via: "desktop", ref: "main", commit: "0123456789abcdef0123", ticket: "CR-142" }] });
    const [mark] = scene.bands[0].marks;
    expect(mark.id).toBe("out:dep_1");
    const cu = owCloseUp(scene, mark.id, NOW, "UTC");
    expect(cu?.steps.map((s) => [s.time, s.label, s.gap])).toEqual([["15:06:05", "Deploy started", null], ["15:10:42", "Finished, change is live", "+4 min 37 s"]]);
    expect(cu?.steps[0].by).toBe("Dana Park, from the desktop app");
    expect(cu?.facts).toEqual([{ label: "Environment", value: "Production" }, { label: "Source", value: "main" }, { label: "Commit", value: "0123456789ab", mono: true }, { label: "Ticket", value: "CR-142" }, { label: "Gate then", value: "Open window" }, { label: "Record", value: "dep_1", mono: true }]);
  });

  it("opens a refusal with its reason, and a deploy with nothing but its time stays honest", () => {
    const scene = build([prod], { deploys: [{ environmentId: "prod", at: "2026-12-07T10:30:00Z" }], refusals: [{ environmentId: "prod", at: "2026-12-08T21:30:11Z", reason: "outside_change_window", label: "acme/web", id: "evt_9" }] });
    const refused = owCloseUp(scene, "ref:evt_9", NOW, "UTC");
    expect(refused?.tone).toBe("bad");
    expect(refused?.steps).toHaveLength(1);
    expect(refused?.steps[0]).toMatchObject({ time: "21:30:11", label: "Refused at the release gate", note: "Outside the change window. Nothing was changed.", by: null });
    expect(refused?.facts).toContainEqual({ label: "Gate then", value: "Closed" });
    const bare = owCloseUp(scene, "out:prod:0", NOW, "UTC");
    expect(bare?.steps.map((s) => s.label)).toEqual(["Finished, change is live"]);
    expect(bare?.facts.map((f) => f.label)).toEqual(["Environment", "Gate then"]);
    expect(owCloseUp(scene, "out:missing", NOW)).toBeNull();
  });

  it("opens a window as everything that happened inside it, in order", () => {
    const deploys = Array.from({ length: OW_MAX_STEPS + 3 }, (_, i) => ({ environmentId: "prod", at: `2026-12-08T10:${String(i * 2).padStart(2, "0")}:05Z`, label: `acme/s${i}` }));
    const scene = build([prod], { deploys, refusals: [{ environmentId: "prod", at: "2026-12-09T11:00:00Z", reason: "deployment_checks_blocking" }] });
    const tuesday = scene.bands[0].segments.find((s) => s.state === "open" && s.from === "2026-12-08T10:00:00.000Z");
    const cu = owCloseUp(scene, tuesday?.id as string, NOW, "UTC");
    expect(cu?.kicker).toBe("One open window");
    expect(cu?.steps[0]).toMatchObject({ time: "10:00:00", label: "Production opened" });
    expect(cu?.steps.at(-1)).toMatchObject({ time: "18:00:00", label: "Production closes", state: "done" });
    expect(cu?.steps).toHaveLength(OW_MAX_STEPS + 2);
    expect(cu?.facts).toEqual(expect.arrayContaining([{ label: "Length", value: "8 h" }, { label: "Went out", value: String(OW_MAX_STEPS + 3) }, { label: "Refused", value: "0" }, { label: "Shown", value: `The last ${OW_MAX_STEPS} of ${OW_MAX_STEPS + 3} actions` }]));
    const today = scene.bands[0].segments.find((s) => s.state === "open" && s.from === "2026-12-09T10:00:00.000Z");
    const live = owCloseUp(scene, today?.id as string, NOW, "UTC");
    expect(live?.steps.map((s) => s.state)).toEqual(["done", "now", "next"]);
    expect(live?.facts).toContainEqual({ label: "Open for", value: "3 h 20 min" });
  });

  it("offers a slot only in an open window that has not ended, starting no sooner than the next quarter hour", () => {
    const scene = build([prod]);
    const segs = scene.bands[0]!.segments;
    const open = segs.filter((x) => x.state === "open");
    const today = open.find((x) => Date.parse(x.from) <= NOW.getTime() && Date.parse(x.to) > NOW.getTime())!;
    const later = open.find((x) => Date.parse(x.from) > NOW.getTime())!;
    const earlier = open.find((x) => Date.parse(x.to) <= NOW.getTime())!;
    const closed = segs.find((x) => x.state === "closed")!;
    expect(owBookable(scene, today.id, NOW)).toEqual({ environmentId: "prod", startsAt: "2026-12-09T15:00:00.000Z" });
    expect(owBookable(scene, later.id, NOW)).toEqual({ environmentId: "prod", startsAt: later.from });
    expect(owBookable(scene, earlier.id, NOW)).toBeNull();
    expect(owBookable(scene, closed.id, NOW)).toBeNull();
    expect(owBookable(scene, "out:prod:0", NOW)).toBeNull();
    // With under a quarter hour of the window left there is nothing to book.
    expect(owBookable(scene, today.id, new Date("2026-12-09T17:50:00Z"))).toBeNull();
  });
});
