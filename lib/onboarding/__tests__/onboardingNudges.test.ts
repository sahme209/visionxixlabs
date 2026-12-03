import { describe, expect, it } from "vitest";
import { planOnboardingNudges } from "../onboardingNudges";
import { forbiddenClaims } from "@/lib/supportAgent/kernel";

const NOW = new Date("2026-12-01T15:00:00Z");
const ago = (days: number) => new Date(NOW.getTime() - days * 86_400_000);

describe("planOnboardingNudges", () => {
  it("nudges a 2-14 day old sign-up with no workspace, once", () => {
    const rows = [{ userId: "u1", createdAt: ago(3), hasWorkspace: false }];
    const [n] = planOnboardingNudges(rows, new Set(), NOW);
    expect(n.userId).toBe("u1");
    expect(forbiddenClaims(n.body)).toEqual([]);
    expect(planOnboardingNudges(rows, new Set(["u1"]), NOW)).toEqual([]);
  });
  it("skips people with a workspace, too new or too old", () => {
    expect(planOnboardingNudges([
      { userId: "a", createdAt: ago(3), hasWorkspace: true },
      { userId: "b", createdAt: ago(1), hasWorkspace: false },
      { userId: "c", createdAt: ago(20), hasWorkspace: false },
    ], new Set(), NOW)).toEqual([]);
  });
});
