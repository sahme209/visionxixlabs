// @vitest-environment jsdom
import { createElement } from "react";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { AgentCore, type AgentCoreCallout } from "../../../desktop/src/components/AgentCore";

afterEach(cleanup);

const CALLOUTS: AgentCoreCallout[] = [
  { id: "tools", label: "Tools", value: "50+", note: "Code, deploys, cloud, pipelines" },
  { id: "helpers", label: "Helpers", value: "3×", note: "Parallel checks on one task" },
  { id: "connectors", label: "Connectors", value: "120+", note: "Services your admin allows" },
  { id: "watching", label: "Watching", value: "24/7", note: "Routines and watches for you" },
];

describe("Agent Core", () => {
  it("names what the Agent can reach as a labelled list and hides the drawing from screen readers", () => {
    const { container } = render(createElement(AgentCore, { mode: "idle", pulseKey: 0, lit: [], callouts: CALLOUTS }));
    expect(screen.getByLabelText("What the Agent can reach").tagName).toBe("DL");
    expect(screen.getByText("Tools")).toBeTruthy();
    expect(screen.getByText("120+")).toBeTruthy();
    expect(container.querySelector(".agent-core-ring")?.getAttribute("aria-hidden")).toBe("true");
    expect(container.querySelector(".agent-core-state")?.textContent).toBe("Ready");
    expect(container.querySelectorAll(".agent-core-callout[data-lit]")).toHaveLength(0);
  });

  it("says its state and lights only the abilities the draft would use", () => {
    const { container, rerender } = render(createElement(AgentCore, { mode: "listening", pulseKey: 4, lit: ["tools", "watching"], callouts: CALLOUTS }));
    expect(container.querySelector(".agent-core")?.getAttribute("data-mode")).toBe("listening");
    expect(container.querySelector(".agent-core-state")?.textContent).toBe("Listening");
    const lit = [...container.querySelectorAll(".agent-core-callout[data-lit] dt")].map(node => node.textContent);
    expect(lit.sort()).toEqual(["Tools", "Watching"]);
    rerender(createElement(AgentCore, { mode: "hearing", pulseKey: 5, level: 0.4, lit: [], callouts: CALLOUTS }));
    expect(container.querySelector(".agent-core-state")?.textContent).toBe("Hearing you");
  });

  it("draws the ring alone, with no list or label, as the compact working mark", () => {
    const { container } = render(createElement(AgentCore, { compact: true, mode: "working", pulseKey: 2 }));
    const core = container.querySelector(".agent-core-compact");
    expect(core?.tagName).toBe("SPAN");
    expect(core?.getAttribute("data-mode")).toBe("working");
    expect(container.querySelector("dl")).toBeNull();
    expect(container.querySelector(".agent-core-state")).toBeNull();
    expect(container.querySelector(".agent-core-ring")?.getAttribute("aria-hidden")).toBe("true");
  });
});
