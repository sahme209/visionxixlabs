/** @vitest-environment jsdom */
import { createElement } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { AgentPlanCard, latestAgentPlan } from "../../desktop/src/components/AgentPlanCard";

afterEach(cleanup);
const plan = (id: string, steps: unknown, status = "executed") => ({ id, toolName: "update_plan", status, resultJson: { kind: "agent_plan", steps } });

describe("Agent plan card", () => {
  it("uses the newest executed plan and ignores other actions", () => {
    const first = [{ text: "Read code", status: "in_progress" }];
    const second = [{ text: "Read code", status: "completed" }, { text: "Write fix", status: "in_progress" }];
    expect(latestAgentPlan([plan("p1", first), plan("p2", second), plan("p3", [{ text: "x", status: "pending" }], "failed"), { id: "o", toolName: "read_github_file", status: "executed" }])).toEqual(second);
    expect(latestAgentPlan([{ id: "o", toolName: "read_github_file", status: "executed" }])).toBeNull();
  });
  it("shows progress and each step's state", () => {
    render(createElement(AgentPlanCard, { live: true, steps: [{ text: "Read code", status: "completed" }, { text: "Write fix", status: "in_progress" }, { text: "Open PR", status: "pending" }] }));
    const card = screen.getByRole("region", { name: "Agent plan" });
    expect(card.textContent).toContain("1 of 3 done");
    expect(card.textContent).toContain("Read code (done)");
    expect(card.textContent).toContain("Write fix (in progress)");
    expect(card.textContent).toContain("Open PR (to do)");
  });
});
