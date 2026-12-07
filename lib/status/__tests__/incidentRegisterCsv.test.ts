import { describe, expect, it } from "vitest";
import { INCIDENT_AUTOPILOT_ACTOR } from "../incidentAutopilot";
import { INCIDENT_REGISTER_CSV_PATH, firstPublicUpdateText, incidentRegisterFrom, incidentRegisterSince, isIncidentSinceDate, medianFirstUpdate, firstUpdateMinutes, incidentOpenedBy, incidentRegisterCsv, type IncidentRegisterInput } from "../incidentRegisterCsv";
import { trustProfile } from "@/lib/trust/trustProfile";

const now = new Date("2026-12-06T12:00:00Z");
const base: IncidentRegisterInput = {
  id: "inc_1", title: "Slack messages delayed", impact: "minor", status: "resolved", components: ["outbound_channel"],
  startedAt: new Date("2026-12-01T10:00:00Z"), resolvedAt: new Date("2026-12-01T10:45:00Z"), createdByUserId: "user_1", updateCount: 3,
};

function rows(csv: string): string[] {
  return csv.trim().split("\n");
}

describe("incident register CSV", () => {
  it("writes one row per incident, newest first, with duration and a link", () => {
    const older = { ...base, id: "inc_0", startedAt: new Date("2026-06-01T00:00:00Z"), resolvedAt: new Date("2026-06-01T02:00:00Z") };
    const csv = incidentRegisterCsv([older, base], "https://visionxixlabs.com/", now);
    const r = rows(csv);
    expect(r).toHaveLength(3);
    expect(r[0]).toContain('"Duration (minutes)"');
    expect(r[1]).toContain('"inc_1"');
    expect(r[1]).toContain('"Slack and Teams notifications"');
    expect(r[1]).toContain('"Minor impact"');
    expect(r[1]).toContain('"2026-12-01T10:45:00Z","45","Resolved","3"');
    expect(r[1]).toContain('"https://visionxixlabs.com/status/incidents/inc_1"');
    expect(r[2]).toContain('"120"');
  });

  it("never invents a resolve time or duration for an open incident", () => {
    const csv = incidentRegisterCsv([{ ...base, status: "monitoring", resolvedAt: null }], "https://x.test", now);
    expect(rows(csv)[1]).toContain('"Still open","","Monitoring a fix"');
  });

  it("labels automatic incidents and leaves out incidents older than 12 months", () => {
    const auto = { ...base, id: "inc_auto", createdByUserId: INCIDENT_AUTOPILOT_ACTOR };
    const old = { ...base, id: "inc_old", startedAt: new Date("2025-11-01T00:00:00Z") };
    const csv = incidentRegisterCsv([auto, old], "https://x.test", now);
    expect(csv).toContain('"Automatic check"');
    expect(csv).not.toContain("inc_old");
  });

  it("says who opened an incident the same way on the page and in the file", () => {
    expect(incidentOpenedBy(INCIDENT_AUTOPILOT_ACTOR)).toBe("Automatic check");
    expect(incidentOpenedBy("user_1")).toBe("V19 team");
  });

  it("quotes away spreadsheet formulas in titles", () => {
    const csv = incidentRegisterCsv([{ ...base, title: "=HYPERLINK(\"x\")" }], "https://x.test", now);
    expect(csv).toContain(`"'=HYPERLINK(""x"")"`);
  });

  it("records how soon the first public update went out, and never invents one", () => {
    const told = incidentRegisterCsv([{ ...base, firstUpdateAt: new Date("2026-12-01T10:12:00Z") }], "https://x.test", now);
    expect(rows(told)[0]).toContain('"Updates published","First update (minutes after start)","Link"');
    expect(rows(told)[1]).toContain('"3","12","https://x.test/status/incidents/inc_1"');
    const silent = incidentRegisterCsv([{ ...base, updateCount: 0, firstUpdateAt: null }], "https://x.test", now);
    expect(rows(silent)[1]).toContain('"0","No update yet"');
    expect(firstUpdateMinutes(base.startedAt, new Date("2026-12-01T09:00:00Z"))).toBe(0);
    expect(firstUpdateMinutes(base.startedAt, null)).toBeNull();
  });

  it("says the first update in words, from the earliest update in any order", () => {
    const start = base.startedAt;
    expect(firstPublicUpdateText(start, [])).toBe("No public update yet");
    expect(firstPublicUpdateText(start, [{ createdAt: new Date("2026-12-01T11:30:00Z") }, { createdAt: new Date("2026-12-01T10:12:00Z") }])).toBe("First public update 12 min after it started");
    expect(firstPublicUpdateText(start, [{ createdAt: new Date("2026-12-01T12:05:00Z") }])).toBe("First public update 2 h 5 min after it started");
    expect(firstPublicUpdateText(start, [{ createdAt: start }])).toBe("First public update at the start");
  });

  it("gives the median time to first update only over incidents that had one", () => {
    const at = (m: number) => new Date(base.startedAt.getTime() + m * 60000);
    const inc = (...mins: number[]) => ({ startedAt: base.startedAt, updates: mins.map((m) => ({ createdAt: at(m) })) });
    expect(medianFirstUpdate([])).toBeNull();
    expect(medianFirstUpdate([inc()])).toBeNull();
    expect(medianFirstUpdate([inc(30, 5), inc(20), inc(), inc(90)])).toEqual({ minutes: 20, counted: 3 });
    expect(medianFirstUpdate([inc(10), inc(20)])).toEqual({ minutes: 15, counted: 2 });
  });

  it("is linked from the trust profile", () => {
    expect(JSON.stringify(trustProfile("https://visionxixlabs.com"))).toContain(`https://visionxixlabs.com${INCIDENT_REGISTER_CSV_PATH}`);
  });

  it("keeps only incidents since the reviewer's date, never more than 12 months back", () => {
    const older = { ...base, id: "inc_0", startedAt: new Date("2026-11-30T23:59:00Z") };
    const sameDay = { ...base, id: "inc_2", startedAt: new Date("2026-12-01T00:00:00Z") };
    const r = rows(incidentRegisterCsv([older, sameDay, base], "https://x.test", now, "2026-12-01"));
    expect(r).toHaveLength(3);
    expect(r.map((l) => l.split(",")[0])).toEqual(['"Incident"', '"inc_1"', '"inc_2"']);
    expect(incidentRegisterFrom(now, "2020-01-01").getTime()).toBe(incidentRegisterSince(now).getTime());
    expect(incidentRegisterFrom(now, null).getTime()).toBe(incidentRegisterSince(now).getTime());
    expect(incidentRegisterFrom(now, "2026-12-01").toISOString()).toBe("2026-12-01T00:00:00.000Z");
  });

  it("accepts only real YYYY-MM-DD dates for since", () => {
    expect(isIncidentSinceDate("2026-12-01")).toBe(true);
    for (const bad of ["2026-02-30", "2026-12-1", "yesterday", "", null, undefined, "2026-12-01T00:00:00Z"]) expect(isIncidentSinceDate(bad)).toBe(false);
  });
});
