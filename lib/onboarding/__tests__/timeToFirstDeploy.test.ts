import { describe, expect, it } from "vitest";
import { durationWords, medianTimeToFirstDeploy, timeToFirstDeployLine } from "../timeToFirstDeploy";

describe("time from sign-up to first deploy", () => {
  it("says the duration in plain words", () => {
    expect(durationWords(30_000)).toBe("under a minute");
    expect(durationWords(60_000)).toBe("1 minute");
    expect(durationWords(23 * 60_000)).toBe("23 minutes");
    expect(durationWords(3 * 3_600_000)).toBe("3 hours");
    expect(durationWords(5 * 86_400_000)).toBe("5 days");
  });

  it("never shows a time that is missing, unreadable or before sign-up", () => {
    expect(timeToFirstDeployLine("2026-12-01T10:00:00Z", "2026-12-01T10:23:00Z")).toBe("From sign-up to this deploy: 23 minutes.");
    expect(timeToFirstDeployLine(null, "2026-12-01T10:23:00Z")).toBeNull();
    expect(timeToFirstDeployLine("nonsense", "2026-12-01T10:23:00Z")).toBeNull();
    expect(timeToFirstDeployLine("2026-12-02T10:00:00Z", "2026-12-01T10:23:00Z")).toBeNull();
  });

  it("takes the median over workspaces that deployed only", () => {
    expect(medianTimeToFirstDeploy([])).toBeNull();
    expect(medianTimeToFirstDeploy([{ signedUpAt: "2026-12-01T00:00:00Z", firstDeployAt: null }])).toBeNull();
    expect(medianTimeToFirstDeploy([
      { signedUpAt: "2026-12-01T00:00:00Z", firstDeployAt: "2026-12-01T00:10:00Z" },
      { signedUpAt: "2026-12-01T00:00:00Z", firstDeployAt: "2026-12-01T00:30:00Z" },
      { signedUpAt: "2026-12-01T00:00:00Z", firstDeployAt: null },
    ])).toEqual({ ms: 20 * 60_000, workspaces: 2 });
  });
});
