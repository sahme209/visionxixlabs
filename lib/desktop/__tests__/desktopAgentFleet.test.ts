import { describe, expect, it } from "vitest";
import { agentSessionStatus, fleetCounts, sortFleet, type AgentSessionSignals } from "../../../desktop/src/lib/agentFleet";

const idle: AgentSessionSignals = { conversationId: "c1", title: "Fix login", sending: false, driving: false, awaitingApproval: false, problem: null, activity: null, lastReply: null };

describe("Agent states on the Agents dashboard", () => {
  it("puts an approval wait ahead of everything, even while a request runs", () => {
    expect(agentSessionStatus({ ...idle, sending: true, awaitingApproval: true })).toMatchObject({ state: "needs_you", detail: "Waiting for your approval" });
  });
  it("shows what a working agent is doing, and app control as its own line", () => {
    expect(agentSessionStatus({ ...idle, sending: true, activity: "Reading repository file" })).toMatchObject({ state: "working", detail: "Reading repository file" });
    expect(agentSessionStatus({ ...idle, sending: true })).toMatchObject({ state: "working", detail: "Thinking…" });
    expect(agentSessionStatus({ ...idle, driving: true })).toMatchObject({ state: "working", detail: "Operating the app" });
  });
  it("flags a problem as needing you, and summarises the last reply on one plain line when idle", () => {
    expect(agentSessionStatus({ ...idle, problem: "The Agent service could not load conversation history." }).state).toBe("needs_you");
    const status = agentSessionStatus({ ...idle, lastReply: "**Done.** Committed\n\n`src/app.ts` on " + "x".repeat(200) });
    expect(status.state).toBe("idle");
    expect(status.detail.startsWith("Done. Committed src/app.ts on")).toBe(true);
    expect(status.detail.length).toBeLessThanOrEqual(110);
    expect(agentSessionStatus(idle).detail).toBe("Ready");
  });
  it("sorts needs-you first, then working, then idle, keeping open order within a state", () => {
    const make = (opened: number, state: "needs_you" | "working" | "idle") => ({ opened, status: { conversationId: null, title: null, state, detail: "" } });
    expect(sortFleet([make(1, "idle"), make(2, "working"), make(3, "needs_you"), make(4, "working")]).map(agent => agent.opened)).toEqual([3, 2, 4, 1]);
    expect(fleetCounts([make(1, "idle").status, make(2, "working").status, null])).toEqual({ needs_you: 0, working: 1, idle: 2 });
  });
});
