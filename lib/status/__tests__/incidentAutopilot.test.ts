import { describe, expect, it } from "vitest";
import { INCIDENT_AUTOPILOT_ACTOR, opensHeldForUnreadMaintenance, planIncidentActions, previousSampleCounts, type OpenIncident } from "../incidentAutopilot";
import type { StatusComponent, StatusVerdict } from "../publicStatusBuilder";

const comp = (id: string, verdict: StatusVerdict, informational = false): StatusComponent => ({ id, label: id === "billing_plane" ? "Billing" : id, verdict, detail: `${id} detail.`, informational });
const prev = (entries: Record<string, StatusVerdict>) => new Map(Object.entries(entries));
const auto = (over: Partial<OpenIncident> = {}): OpenIncident => ({ id: "i1", title: "Billing degraded", impact: "minor", status: "investigating", components: ["billing_plane"], createdByUserId: INCIDENT_AUTOPILOT_ACTOR, ...over });

describe("planIncidentActions", () => {
  it("does nothing on a single bad reading", () => {
    expect(planIncidentActions({ current: [comp("billing_plane", "down")], previous: prev({ billing_plane: "operational" }), open: [] })).toEqual([]);
  });
  it("opens an incident after two bad readings, major when down", () => {
    const [a] = planIncidentActions({ current: [comp("billing_plane", "down")], previous: prev({ billing_plane: "degraded" }), open: [] });
    expect(a).toMatchObject({ kind: "open", componentId: "billing_plane", impact: "major", title: "Billing unavailable" });
  });
  it("never acts on unknown readings or informational components", () => {
    expect(planIncidentActions({ current: [comp("billing_plane", "unknown"), comp("autonomy_loop", "down", true)], previous: prev({ billing_plane: "down", autonomy_loop: "down" }), open: [] })).toEqual([]);
    expect(planIncidentActions({ current: [comp("billing_plane", "unknown")], previous: prev({ billing_plane: "operational" }), open: [auto()] })).toEqual([]);
  });
  it("leaves a person's incident alone and does not duplicate it", () => {
    const human = auto({ createdByUserId: "user_1" });
    expect(planIncidentActions({ current: [comp("billing_plane", "operational")], previous: prev({ billing_plane: "operational" }), open: [human] })).toEqual([]);
    expect(planIncidentActions({ current: [comp("billing_plane", "down")], previous: prev({ billing_plane: "down" }), open: [human] })).toEqual([]);
  });
  it("does not open a second incident for a component already covered", () => {
    const actions = planIncidentActions({ current: [comp("billing_plane", "degraded")], previous: prev({ billing_plane: "degraded" }), open: [auto()] });
    expect(actions).toEqual([]);
  });
  it("raises impact when a degraded component goes down", () => {
    const [a] = planIncidentActions({ current: [comp("billing_plane", "down")], previous: prev({ billing_plane: "degraded" }), open: [auto()] });
    expect(a).toMatchObject({ kind: "update", status: "investigating", impact: "major" });
  });
  it("moves to monitoring on recovery, then resolves after a second good reading", () => {
    const [m] = planIncidentActions({ current: [comp("billing_plane", "operational")], previous: prev({ billing_plane: "degraded" }), open: [auto()] });
    expect(m).toMatchObject({ kind: "update", status: "monitoring" });
    const [r] = planIncidentActions({ current: [comp("billing_plane", "operational")], previous: prev({ billing_plane: "operational" }), open: [auto({ status: "monitoring" })] });
    expect(r).toMatchObject({ kind: "resolve", incidentId: "i1" });
  });
  it("reopens investigation when a monitored component fails again", () => {
    const [a] = planIncidentActions({ current: [comp("billing_plane", "degraded")], previous: prev({ billing_plane: "operational" }), open: [auto({ status: "monitoring" })] });
    expect(a).toMatchObject({ kind: "update", status: "investigating" });
  });
  it("opens nothing for a component inside a maintenance window", () => {
    expect(planIncidentActions({ current: [comp("billing_plane", "down")], previous: prev({ billing_plane: "down" }), open: [], maintenance: new Set(["billing_plane"]) })).toEqual([]);
  });
  it("opens nothing while the maintenance windows can't be read, but still updates and resolves", () => {
    const input = { current: [comp("billing_plane", "down"), comp("website", "operational")], previous: prev({ billing_plane: "down", website: "operational" }), open: [auto({ id: "i2", components: ["website"], status: "monitoring" })] };
    const actions = planIncidentActions({ ...input, maintenance: null });
    expect(actions).toEqual([expect.objectContaining({ kind: "resolve", incidentId: "i2" })]);
    expect(opensHeldForUnreadMaintenance(input)).toEqual(["billing_plane"]);
  });
  it("holds nothing when nothing would have opened", () => {
    expect(opensHeldForUnreadMaintenance({ current: [comp("billing_plane", "down")], previous: prev({ billing_plane: "operational" }), open: [] })).toEqual([]);
  });
});

describe("previousSampleCounts", () => {
  const now = new Date("2026-12-09T12:00:00Z");
  const ago = (min: number) => new Date(now.getTime() - min * 60_000);
  it("counts the sample from the hour before", () => {
    expect(previousSampleCounts(ago(60), now)).toBe(true);
    expect(previousSampleCounts(ago(15), now)).toBe(true);
    expect(previousSampleCounts(ago(120), now)).toBe(true);
  });
  it("never counts a sample from hours or days ago as the check just before", () => {
    expect(previousSampleCounts(ago(121), now)).toBe(false);
    expect(previousSampleCounts(ago(3 * 24 * 60), now)).toBe(false);
  });
  it("never counts a sample taken minutes ago, or one from the future", () => {
    expect(previousSampleCounts(ago(2), now)).toBe(false);
    expect(previousSampleCounts(ago(-30), now)).toBe(false);
  });
  it("never counts a missing or unreadable time", () => {
    expect(previousSampleCounts(null, now)).toBe(false);
    expect(previousSampleCounts("2026-12-09T11:00:00Z", now)).toBe(false);
    expect(previousSampleCounts(new Date("nope"), now)).toBe(false);
  });
});
