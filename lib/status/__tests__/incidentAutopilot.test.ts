import { describe, expect, it } from "vitest";
import { INCIDENT_AUTOPILOT_ACTOR, planIncidentActions, type OpenIncident } from "../incidentAutopilot";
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
});
