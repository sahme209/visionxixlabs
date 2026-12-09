import { describe, expect, it } from "vitest";
import { PRESENCE_STILL_AFTER_SECONDS, presenceFirstName, presenceGreeting, presenceLede, presenceStepsHead, presenceTitle, presenceWorkingLine } from "../../../desktop/src/lib/agentPresence";

describe("the Agent's own voice", () => {
  it("greets by first name only when there is a real name", () => {
    expect(presenceFirstName("Samir Ahmed")).toBe("Samir");
    expect(presenceFirstName("  Dana  ")).toBe("Dana");
    expect(presenceFirstName("Zoë O'Neil")).toBe("Zoë");
    expect(presenceFirstName("dana@example.test")).toBeNull();
    expect(presenceFirstName("user_4411")).toBeNull();
    expect(presenceFirstName("")).toBeNull();
    expect(presenceFirstName(undefined)).toBeNull();
  });

  it("greets for the time of day", () => {
    expect(presenceGreeting(new Date(2026, 11, 9, 9), "Samir Ahmed")).toBe("Good morning, Samir.");
    expect(presenceGreeting(new Date(2026, 11, 9, 14))).toBe("Good afternoon.");
    expect(presenceGreeting(new Date(2026, 11, 9, 20), "dana@example.test")).toBe("Good evening.");
    expect(presenceGreeting(new Date(2026, 11, 9, 2), "Dana")).toBe("Working late, Dana.");
  });

  it("says it is an AI and what it will do, in every mode", () => {
    for (const mode of ["build", "plan", "inspect", "engineer", "deepops"]) {
      const lede = presenceLede(mode);
      expect(lede).toMatch(/^I'm V19's AI agent\./);
      expect(lede).toMatch(/I'll stay on it/);
      expect(lede).toMatch(/approv/);
    }
    expect(presenceTitle("build")).toBe("What should we build?");
    expect(presenceTitle("inspect")).toBe("What can I take care of?");
  });

  it("speaks in the first person while it works and says when it is still there", () => {
    expect(presenceWorkingLine({ elapsedSeconds: 0 })).toBe("I'm on it");
    expect(presenceWorkingLine({ looking: true, elapsedSeconds: 3 })).toBe("I'm looking into it");
    expect(presenceWorkingLine({ answering: true, looking: true, elapsedSeconds: 90 })).toBe("I'm writing my answer");
    expect(presenceWorkingLine({ building: true, answering: true, elapsedSeconds: 90 })).toBe("I'm building it");
    expect(presenceWorkingLine({ elapsedSeconds: PRESENCE_STILL_AFTER_SECONDS })).toBe("Still on it");
    expect(presenceWorkingLine({ looking: true, elapsedSeconds: PRESENCE_STILL_AFTER_SECONDS + 1 })).toBe("Still looking into it");
    expect(presenceStepsHead(2)).toBe("On it");
    expect(presenceStepsHead(PRESENCE_STILL_AFTER_SECONDS)).toBe("Still on it");
  });
});
