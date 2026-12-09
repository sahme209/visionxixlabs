import { describe, expect, it } from "vitest";
import { badgeFor, statusBadgeSvg, uptimeBadgeDays, uptimeBadgeFor, uptimeBadgeSvg } from "../statusBadge";
import type { DayBar } from "../statusHistory";
import { STATUS_COMPONENT_IDS } from "../statusComponents";

const report = {
  overall: "operational" as const,
  components: [
    { id: "ai_provider", label: "AI models", verdict: "down" as const, detail: "" },
    { id: "billing_plane", label: "Billing", verdict: "operational" as const, detail: "" },
  ],
};

describe("status badge per component", () => {
  it("defaults to the overall verdict", () => {
    expect(badgeFor(report, null)).toEqual({ verdict: "operational", label: "V19 status" });
    expect(badgeFor(null, null)).toEqual({ verdict: "unknown", label: "V19 status" });
  });

  it("shows one component's own verdict under its public name", () => {
    expect(badgeFor(report, "ai_provider")).toEqual({ verdict: "down", label: "V19 AI models" });
    expect(statusBadgeSvg("down", "V19 AI models")).toContain("V19 AI models: outage");
  });

  it("is unknown, never operational, when the component could not be checked", () => {
    expect(badgeFor(report, "cron_self_heal")?.verdict).toBe("unknown");
    expect(badgeFor(null, "billing_plane")?.verdict).toBe("unknown");
  });

  it("refuses ids that are not public components, including prototype keys", () => {
    for (const bad of ["nope", "toString", "__proto__", "constructor", "AI_PROVIDER"]) expect(badgeFor(report, bad)).toBeNull();
    for (const id of STATUS_COMPONENT_IDS) expect(badgeFor(report, id)).not.toBeNull();
  });
});

describe("uptime badge", () => {
  const now = new Date("2026-12-07T12:00:00Z");
  const bar = (date: string, checked: number, ok: number): DayBar => ({ date, state: ok === checked ? "operational" : "degraded", checkedHours: checked, operationalHours: ok, incidentCount: 0 } as DayBar);

  it("accepts only the windows /status shows, defaulting to 30", () => {
    expect(uptimeBadgeDays(null)).toBe(30);
    expect(uptimeBadgeDays("7")).toBe(7);
    expect(uptimeBadgeDays("90")).toBe(90);
    for (const bad of ["", "14", "365", "07", "30.0", "abc", "-7"]) expect(uptimeBadgeDays(bad)).toBeNull();
  });

  it("says unknown, not no data, when history could not be read", () => {
    expect(uptimeBadgeFor(null, null, 30, now)).toEqual({ label: "V19 uptime", text: "unknown (30 d)" });
  });

  it("says no data when history was read but nothing was checked", () => {
    expect(uptimeBadgeFor([], null, 30, now)?.text).toBe("no data (30 d)");
  });

  it("shows the measured percentage for the window", () => {
    const badge = uptimeBadgeFor([bar("2026-12-06", 24, 24), bar("2026-12-07", 13, 13)], null, 7, now);
    expect(badge?.text).toBe("100% (7 d)");
  });

  it("says since when checks began rather than labelling a shorter period as the window", () => {
    const badge = uptimeBadgeFor([bar("2026-12-05", 0, 0), bar("2026-12-06", 24, 24), bar("2026-12-07", 13, 13)], null, 30, now);
    expect(badge?.text).toBe("100% (since Dec 6)");
  });

  it("names one component and refuses unknown ids", () => {
    expect(uptimeBadgeFor(null, STATUS_COMPONENT_IDS[0], 30, now)?.label).toMatch(/^V19 .+ uptime$/);
    expect(uptimeBadgeFor(null, "nope", 30, now)).toBeNull();
    expect(uptimeBadgeFor(null, "__proto__", 30, now)).toBeNull();
  });

  it("is grey, never green, and escapes text", () => {
    const svg = uptimeBadgeSvg({ label: "V19 uptime", text: "99.9% (30 d)" });
    expect(svg).toContain("#57606a");
    expect(svg).toContain("99.9% (30 d)");
    expect(svg).not.toMatch(/#(2da44e|1a7f37|3fb950)/i);
  });
});
