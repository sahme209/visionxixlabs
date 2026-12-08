import { describe, expect, it } from "vitest";
import { judgeFlagRollout, type FlagServiceEvidence } from "../flagHealth";

const t0 = new Date("2026-12-06T12:00:00Z").getTime();
const at = (min: number) => new Date(t0 + min * 60_000);
const runs = (from: number, oks: boolean[], checkId = "c1") => oks.map((ok, i) => ({ at: at(from + i * 5), checkId, ok, latencyMs: 100 }));

function svc(over: Partial<FlagServiceEvidence>): FlagServiceEvidence {
  return { service: "Checkout API", releasedAfterStart: false, probesSince: runs(0, [true, true, true]), probesBefore: runs(-60, [true, true, true, true]), trafficSince: null, trafficBefore: null, ...over };
}

describe("judgeFlagRollout", () => {
  it("keeps the flag when every service is healthy", () => {
    const j = judgeFlagRollout([svc({})]);
    expect(j.revert).toBe(false);
    expect(j.services).toEqual([{ service: "Checkout API", outcome: "healthy" }]);
  });

  it("reverts when a check fails its last two runs after the flag change, and words the reason for a flag", () => {
    const j = judgeFlagRollout([svc({ probesSince: runs(0, [true, false, false]) })]);
    expect(j.revert).toBe(true);
    expect(j.reasons[0]).toMatch(/^Checkout API: /);
    expect(j.reasons.join(" ")).not.toMatch(/release/);
  });

  it("does not blame the flag for a deployment that went live after it started", () => {
    const j = judgeFlagRollout([svc({ releasedAfterStart: true, probesSince: runs(0, [false, false, false]) })]);
    expect(j.revert).toBe(false);
    expect(j.services[0]!.outcome).toBe("release_after_start");
  });

  it("does not blame the flag for a service that was already failing before it", () => {
    const j = judgeFlagRollout([svc({ probesBefore: runs(-60, [false, false, false]), probesSince: runs(0, [false, false]) })]);
    expect(j.revert).toBe(false);
    expect(j.services[0]!.outcome).toBe("failing_before");
  });

  it("never reverts on degraded or not enough data", () => {
    expect(judgeFlagRollout([svc({ probesSince: runs(0, [true, false, true, true]) })]).revert).toBe(false);
    expect(judgeFlagRollout([svc({ probesSince: runs(0, [false]) })]).services[0]!.outcome).toBe("unknown");
  });

  it("reverts on a server-error jump in real traffic", () => {
    const j = judgeFlagRollout([svc({ trafficSince: { requests: 200, errors: 30, p95Ms: 120 }, trafficBefore: { requests: 2000, errors: 4, p95Ms: 110 } })]);
    expect(j.revert).toBe(true);
    expect(j.reasons[0]).toMatch(/server errors/);
  });

  it("names only the failing service when several are watched", () => {
    const j = judgeFlagRollout([svc({ service: "Web" }), svc({ service: "Payments", probesSince: runs(0, [false, false, false]) })]);
    expect(j.revert).toBe(true);
    expect(j.reasons).toHaveLength(1);
    expect(j.reasons[0]).toMatch(/^Payments: /);
  });

  it("keeps the flag when the environment has no Watch service", () => {
    expect(judgeFlagRollout([])).toEqual({ revert: false, reasons: [], services: [] });
  });
});
