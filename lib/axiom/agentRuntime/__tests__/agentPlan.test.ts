import { describe, expect, it } from "vitest";
import { MAX_AGENT_PLAN_STEPS, parseAgentPlan } from "../agentPlan";

describe("Agent plan (to-do list)", () => {
  it("accepts a clean plan and normalizes whitespace", () => {
    expect(parseAgentPlan({ steps: [{ text: " Read   the middleware ", status: "completed" }, { text: "Add tests", status: "in_progress" }, { text: "Open PR", status: "pending" }] }))
      .toEqual([{ text: "Read the middleware", status: "completed" }, { text: "Add tests", status: "in_progress" }, { text: "Open PR", status: "pending" }]);
  });
  it.each([
    null, [], {}, { steps: [] }, { steps: "x" }, { steps: [{ text: "a", status: "done" }] }, { steps: [{ text: "", status: "pending" }] },
    { steps: [{ text: "a", status: "pending", extra: 1 }] }, { steps: [{ text: "a", status: "pending" }], other: 1 },
    { steps: [{ text: "a", status: "in_progress" }, { text: "b", status: "in_progress" }] },
    { steps: [{ text: "x".repeat(201), status: "pending" }] },
    { steps: Array.from({ length: MAX_AGENT_PLAN_STEPS + 1 }, () => ({ text: "a", status: "pending" })) },
  ])("refuses malformed plan %#", (value) => {
    expect(parseAgentPlan(value)).toBeNull();
  });
});
