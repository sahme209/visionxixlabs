import { describe, expect, it } from "vitest";
import { canUpdate, dailyBars, feedLastModified, incidentFeed, incidentUpdateSchema, newIncidentSchema, uptimeSummary, type Sample } from "../statusHistory";

const now = new Date("2026-11-29T05:30:00Z");
const at = (iso: string, overall: Sample["overall"] = "operational"): Sample => ({ takenAt: new Date(iso), overall });

describe("daily bars", () => {
  it("covers 90 days ending today and marks days with no checks as not checked", () => {
    const bars = dailyBars([at("2026-11-29T01:05:00Z")], [], now);
    expect(bars).toHaveLength(90);
    expect(bars.at(-1)).toMatchObject({ date: "2026-11-29", state: "operational", checkedHours: 1 });
    expect(bars[0]).toMatchObject({ date: "2026-09-01", state: "no_data", checkedHours: 0 });
  });
  it("a single down hour marks the day down; degraded beats partial", () => {
    const bars = dailyBars([at("2026-11-28T01:00:00Z"), at("2026-11-28T02:00:00Z", "down"), at("2026-11-27T01:00:00Z", "degraded"), at("2026-11-26T01:00:00Z", "unknown"), at("2026-11-26T02:00:00Z")], [], now);
    const by = Object.fromEntries(bars.map((b) => [b.date, b.state]));
    expect(by["2026-11-28"]).toBe("down");
    expect(by["2026-11-27"]).toBe("degraded");
    expect(by["2026-11-26"]).toBe("partial");
  });
  it("counts at most one sample per hour", () => {
    const bars = dailyBars([at("2026-11-29T01:05:00Z"), at("2026-11-29T01:40:00Z")], [], now);
    expect(bars.at(-1)!.checkedHours).toBe(1);
  });
  it("counts incidents on the day they started", () => {
    expect(dailyBars([], [{ startedAt: new Date("2026-11-20T10:00:00Z") }], now).find((b) => b.date === "2026-11-20")!.incidentCount).toBe(1);
  });
});

describe("uptime summary", () => {
  it("never counts unchecked hours as up", () => {
    const samples = Array.from({ length: 6 }, (_, h) => at(`2026-11-29T0${h}:05:00Z`));
    const s = uptimeSummary(dailyBars(samples, [], now, 1), now);
    expect(s).toEqual({ operationalPercent: 100, uncheckedHours: 0, elapsedHours: 6, since: "2026-11-29", partial: false });
    const gap = uptimeSummary(dailyBars(samples.slice(0, 3), [], now, 1), now);
    expect(gap.operationalPercent).toBe(50);
    expect(gap.uncheckedHours).toBe(3);
  });
  it("leaves out hours before checks began but counts every unchecked hour after", () => {
    // Checks began at 02:00 today; the 89 earlier days and the first two hours are not part of the record.
    const s = uptimeSummary(dailyBars([at("2026-11-29T02:05:00Z"), at("2026-11-29T03:05:00Z")], [], now), now);
    expect(s).toEqual({ operationalPercent: 50, uncheckedHours: 2, elapsedHours: 4, since: "2026-11-29", partial: true });
  });
  it("never trims a gap after checks began, so a stopped sampler still counts against uptime", () => {
    const bars = dailyBars([at("2026-11-20T00:05:00Z"), at("2026-11-29T05:05:00Z")], [], now);
    const s = uptimeSummary(bars, now);
    expect(s.since).toBe("2026-11-20");
    expect(s.elapsedHours).toBe(9 * 24 + 6);
    expect(s.operationalPercent).toBeLessThan(1);
  });
  it("reports no figure before any check exists", () => {
    expect(uptimeSummary(dailyBars([], [], now), now).operationalPercent).toBeNull();
  });
});

describe("incidents", () => {
  it("validates new incidents and updates", () => {
    expect(newIncidentSchema.safeParse({ title: "Sign-in slow", impact: "minor", body: "Looking into it" }).success).toBe(true);
    expect(newIncidentSchema.safeParse({ title: "x", impact: "minor", body: "Looking" }).success).toBe(false);
    expect(newIncidentSchema.safeParse({ title: "Sign-in slow", impact: "huge", body: "Looking" }).success).toBe(false);
    expect(newIncidentSchema.safeParse({ title: "Sign-in slow", impact: "minor", body: "Looking", extra: 1 }).success).toBe(false);
    expect(incidentUpdateSchema.safeParse({ status: "resolved", body: "Fixed now" }).success).toBe(true);
  });
  it("a resolved incident cannot be updated", () => {
    expect(canUpdate("monitoring")).toBe(true);
    expect(canUpdate("resolved")).toBe(false);
  });
  it("builds an escaped Atom feed", () => {
    const xml = incidentFeed("https://visionxixlabs.com", [{ id: "i1", title: "API <errors> & delays", impact: "major", status: "resolved", startedAt: new Date("2026-11-20T10:00:00Z"), updatedAt: new Date("2026-11-20T11:00:00Z"), updates: [{ status: "resolved", body: "Fixed", createdAt: new Date("2026-11-20T11:00:00Z") }] }], now);
    expect(xml).toContain('<feed xmlns="http://www.w3.org/2005/Atom">');
    expect(xml).toContain("API &lt;errors&gt; &amp; delays (major, resolved)");
    expect(xml).toContain("https://visionxixlabs.com/status#incident-i1");
    expect(xml).not.toContain("<errors>");
  });
});

describe("sampleOverall", () => {
  it("ignores the informational agent-activity component in stored samples", async () => {
    const { sampleOverall } = await import("../statusHistory");
    expect(sampleOverall("unknown", [{ id: "autonomy_loop", verdict: "unknown" }, { id: "billing_plane", verdict: "operational" }])).toBe("operational");
    expect(sampleOverall("unknown", [{ id: "billing_plane", verdict: "unknown" }])).toBe("unknown");
    expect(sampleOverall("degraded", [{ id: "autonomy_loop", verdict: "operational" }, { id: "outbound_channel", verdict: "degraded" }])).toBe("degraded");
    expect(sampleOverall("operational", null)).toBe("operational");
  });
});

describe("per-component history and durations", () => {
  const now = new Date("2026-12-03T05:30:00Z");
  const at = (h: number) => new Date(Date.UTC(2026, 11, 3, h));
  it("builds a component's bars from its own verdicts and its own incidents", async () => {
    const { componentDailyBars, componentVerdict } = await import("../statusHistory");
    const samples = [
      { takenAt: at(0), componentsJson: [{ id: "db", verdict: "operational" }, { id: "mail", verdict: "down" }] },
      { takenAt: at(1), componentsJson: [{ id: "db", verdict: "degraded" }] },
      { takenAt: at(2), componentsJson: [{ id: "mail", verdict: "operational" }] },
      { takenAt: at(3), componentsJson: "corrupt" },
    ];
    expect(componentVerdict([{ id: "db", verdict: "weird" }], "db")).toBeNull();
    const db = componentDailyBars(samples, [{ startedAt: at(1), components: ["db"] }, { startedAt: at(1), components: ["mail"] }], "db", now, 2);
    expect(db[1]).toMatchObject({ state: "degraded", checkedHours: 2, operationalHours: 1, incidentCount: 1 });
    const mail = componentDailyBars(samples, [], "mail", now, 2);
    expect(mail[1]).toMatchObject({ state: "down", checkedHours: 2, incidentCount: 0 });
  });
  it("windows uptime and formats incident durations", async () => {
    const { windowUptime, incidentDuration, dailyBars } = await import("../statusHistory");
    const bars = dailyBars([{ takenAt: at(0), overall: "operational" }], [], now, 90);
    expect(windowUptime(bars, now, 1)).toMatchObject({ elapsedHours: 6, uncheckedHours: 5, partial: false });
    // Checks began today, so a 7-day window covers only today and says so.
    expect(windowUptime(bars, now, 7)).toMatchObject({ elapsedHours: 6, partial: true, since: "2026-12-03" });
    const older = dailyBars([{ takenAt: new Date(Date.UTC(2026, 9, 1)), overall: "operational" }, { takenAt: at(0), overall: "operational" }], [], now, 90);
    expect(windowUptime(older, now, 7)).toMatchObject({ elapsedHours: 6 * 24 + 6, partial: false });
    expect(incidentDuration(at(0), new Date(at(0).getTime() + 35 * 60_000), now)).toBe("35 min");
    expect(incidentDuration(at(0), new Date(at(0).getTime() + 134 * 60_000), now)).toBe("2 h 14 min");
    expect(incidentDuration(new Date(Date.UTC(2026, 10, 30, 1)), null, now)).toBe("3 d 4 h");
  });
  it("words the 7, 30 and 90-day windows for each component, saying no data rather than a number", async () => {
    const { uptimeWindowsText, dailyBars, windowUptime } = await import("../statusHistory");
    const bars = dailyBars([{ takenAt: at(0), overall: "operational" }], [], now, 90);
    const text = uptimeWindowsText(bars, now);
    // Checks began today: no window is covered yet, so only a "since" figure is shown.
    expect(text).toBe(`since Dec 3 ${windowUptime(bars, now, 90).operationalPercent}% checked and operational`);
    const tenDays = dailyBars([{ takenAt: new Date(Date.UTC(2026, 10, 23)), overall: "operational" }, { takenAt: at(0), overall: "operational" }], [], now, 90);
    expect(uptimeWindowsText(tenDays, now)).toMatch(/^7 days .+% · since Nov 23 .+% checked and operational$/);
    const full = dailyBars([{ takenAt: new Date(Date.UTC(2026, 8, 5)), overall: "operational" }, { takenAt: at(0), overall: "operational" }], [], now, 90);
    expect(uptimeWindowsText(full, now)).toMatch(/^7 days .+ · 30 days .+ · 90 days .+ checked and operational$/);
    expect(uptimeWindowsText(dailyBars([], [], now, 90), now)).toBe("7 days no data · 30 days no data · 90 days no data checked and operational");
  });
});

describe("feed updated time", () => {
  const inc = (id: string, started: string, updated: string, updates: string[] = []) => ({ id, title: id, impact: "minor", status: "resolved", startedAt: new Date(started), updatedAt: new Date(updated), updates: updates.map((u) => ({ status: "resolved", body: "x", createdAt: new Date(u) })) });

  it("is the newest change across every incident, not the newest-started incident's", () => {
    const list = [inc("new", "2026-12-07T09:00:00Z", "2026-12-07T09:00:00Z"), inc("old", "2026-12-01T08:00:00Z", "2026-12-08T12:00:00Z")];
    expect(feedLastModified(list)?.toISOString()).toBe("2026-12-08T12:00:00.000Z");
    expect(incidentFeed("https://visionxixlabs.com", list, now)).toContain("<updated>2026-12-08T12:00:00.000Z</updated>\n  <entry>");
  });
  it("counts an update newer than its incident's record", () => {
    const list = [inc("a", "2026-12-07T09:00:00Z", "2026-12-07T09:00:00Z", ["2026-12-07T10:30:00Z"])];
    expect(feedLastModified(list)?.toISOString()).toBe("2026-12-07T10:30:00.000Z");
    expect(incidentFeed("https://visionxixlabs.com", list, now)).toContain("<updated>2026-12-07T10:30:00.000Z</updated>\n    <content");
  });
  it("has no modification time for an empty feed", () => {
    expect(feedLastModified([])).toBeUndefined();
  });
});
