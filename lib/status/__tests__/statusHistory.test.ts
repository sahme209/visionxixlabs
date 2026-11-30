import { describe, expect, it } from "vitest";
import { canUpdate, dailyBars, incidentFeed, incidentUpdateSchema, newIncidentSchema, uptimeSummary, type Sample } from "../statusHistory";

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
    expect(s).toEqual({ operationalPercent: 100, uncheckedHours: 0, elapsedHours: 6 });
    const gap = uptimeSummary(dailyBars(samples.slice(0, 3), [], now, 1), now);
    expect(gap.operationalPercent).toBe(50);
    expect(gap.uncheckedHours).toBe(3);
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
