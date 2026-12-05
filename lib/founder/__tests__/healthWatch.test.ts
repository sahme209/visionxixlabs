import { describe, expect, it } from "vitest";
import type { WorkspaceHealth } from "../operations";
import { healthAlert, healthChanges, healthWatchDue, readHealthSnapshot, snapshotOf } from "../healthWatch";

const ws = (id: string, band: WorkspaceHealth["band"], over: Partial<WorkspaceHealth> = {}): WorkspaceHealth => ({
  organizationId: id, score: band === "at_risk" ? 40 : band === "watch" ? 60 : 90, band, reasons: band === "at_risk" ? ["Card payment failed", "No activity for over 14 days"] : [],
  paying: true, tier: "team", lastActiveAt: null, deployments30: 0, aiCalls30: 0, members: 2, ...over,
});

describe("health watch", () => {
  it("snapshots paying workspaces only", () => {
    expect(snapshotOf([ws("org_aaaaaa1", "healthy"), ws("org_free001", "at_risk", { paying: false })])).toEqual({ org_aaaaaa1: "healthy" });
  });
  it("treats the first run as a baseline", () => {
    const c = healthChanges(null, [ws("org_aaaaaa1", "at_risk")]);
    expect(c).toMatchObject({ baseline: true, newlyAtRisk: [], payingAtRisk: 1 });
    expect(healthAlert(c)).toBeNull();
  });
  it("finds paying customers that slipped and ones that came back", () => {
    const c = healthChanges({ org_aaaaaa1: "watch", org_bbbbbb2: "at_risk", org_cccccc3: "at_risk", org_dddddd4: "at_risk" }, [
      ws("org_aaaaaa1", "at_risk"), ws("org_bbbbbb2", "healthy"), ws("org_cccccc3", "at_risk"), ws("org_dddddd4", "at_risk", { paying: false }),
    ]);
    expect(c.newlyAtRisk.map((w) => w.organizationId)).toEqual(["org_aaaaaa1"]);
    expect(c.recovered).toEqual([{ organizationId: "org_bbbbbb2", band: "healthy" }, { organizationId: "org_dddddd4", band: "not_paying" }]);
    expect(c.payingAtRisk).toBe(2);
    const alert = healthAlert(c)!;
    expect(alert.subject).toBe("[V19 customers] 1 paying customer now at risk");
    expect(alert.text).toContain("Workspace …aaaaa1 (team plan, score 40): Card payment failed; No activity for over 14 days.");
    expect(alert.text).toContain("/founder/workspaces/org_aaaaaa1");
    expect(alert.text).toContain('Back from "At risk": Workspace …bbbbb2, Workspace …ddddd4');
    expect(alert.text).toContain("Nothing was changed or sent to them.");
  });
  it("stays quiet when nobody slipped", () => {
    expect(healthAlert(healthChanges({ org_aaaaaa1: "at_risk" }, [ws("org_aaaaaa1", "at_risk")]))).toBeNull();
  });
  it("runs at most every 20 hours and reads snapshots defensively", () => {
    const now = new Date("2026-12-05T12:00:00Z");
    expect(healthWatchDue(null, now)).toBe(true);
    expect(healthWatchDue(new Date("2026-12-05T00:00:00Z"), now)).toBe(false);
    expect(healthWatchDue(new Date("2026-12-04T15:00:00Z"), now)).toBe(true);
    expect(readHealthSnapshot({ bands: { a: "at_risk", b: "bogus", c: 3 } })).toEqual({ a: "at_risk" });
    expect(readHealthSnapshot(null)).toBeNull();
  });
});
