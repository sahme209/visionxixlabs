import { describe, expect, it } from "vitest";
import { QUIET_AFTER_DAYS, watchHealth } from "../watchHealth";

const now = new Date("2026-12-01T12:00:00Z");
const daysAgo = (d: number) => new Date(now.getTime() - d * 86_400_000);

describe("watchHealth", () => {
  it("ignores environments without a cloud: tag", () => {
    expect(watchHealth([{ id: "e1", name: "Staging", tags: ["team:web"] }], new Map(), now)).toEqual([]);
  });

  it("marks a watch that never sent anything, a quiet one, and a receiving one, worst first", () => {
    const envs = [
      { id: "a", name: "Prod EU", tags: ["cloud:aws-111111111111"] },
      { id: "b", name: "Prod US", tags: ["cloud:aws-222222222222", "cloud:k8s-us"] },
      { id: "c", name: "Payments", tags: ["cloud:azure-sub"] },
    ];
    const seen = new Map([["a", daysAgo(1)], ["b", daysAgo(QUIET_AFTER_DAYS + 1)]]);
    const out = watchHealth(envs, seen, now);
    expect(out.map((w) => [w.environment, w.state])).toEqual([["Payments", "never"], ["Prod US", "quiet"], ["Prod EU", "receiving"]]);
    expect(out[1].accounts).toEqual(["aws-222222222222", "k8s-us"]);
    expect(out[2].lastSeenAt).toBe(daysAgo(1).toISOString());
    expect(out[0].lastSeenAt).toBeNull();
  });

  it("treats exactly the quiet boundary as still receiving", () => {
    const out = watchHealth([{ id: "a", name: "A", tags: ["cloud:gcp-p"] }], new Map([["a", daysAgo(QUIET_AFTER_DAYS)]]), now);
    expect(out[0].state).toBe("receiving");
  });
});
