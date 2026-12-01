import { describe, expect, it } from "vitest";
import { computeDowntimeAvoided, medianHours } from "../downtimeAvoided";

describe("downtime avoided", () => {
  it("values stopped changes at the failure rate and contained ones by the fleet they never reached", () => {
    const r = computeDowntimeAvoided({
      costPerHour: 300_000, outageHours: 2, outageHoursSource: "measured", changeFailureRate: 0.1, changeFailureRateSource: "measured",
      stopped: [{ id: "c1", reason: "contract_violation", target: "sensor/a" }, { id: "c2", reason: "deployment_freeze_active", target: "x" }],
      contained: [{ id: "c3", target: "flags/pay", blastRadiusPercent: 5 }],
      refusedDeployments: { deployment_freeze_active: 3 },
    });
    expect(r.stopped).toMatchObject({ count: 2, expectedOutagesAvoided: 0.2, value: 120_000, byReason: { contract_violation: 1 } });
    expect(r.contained.value).toBe(570_000);
    expect(r.contained.items[0]).toEqual({ id: "c3", target: "flags/pay", blastRadiusPercent: 5, value: 570_000 });
    expect(r.total).toBe(690_000);
    expect(r.refusedDeployments.count).toBe(3);
    expect(r.stopped.formula).toBe("2 stopped × 10% change failure rate × 2 h × $300,000/h = $120,000");
  });

  it("takes the median recovery time", () => {
    expect(medianHours([3_600_000, 7_200_000, 36_000_000])).toBe(2);
    expect(medianHours([])).toBeNull();
  });
});
