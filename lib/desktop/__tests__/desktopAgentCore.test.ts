// @vitest-environment jsdom
import { createElement } from "react";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { AgentCore, AgentReach, type AgentCoreCallout } from "../../../desktop/src/components/AgentCore";
import { AgentAura } from "../../../desktop/src/components/AgentAura";
import { AURA_ABILITY, AURA_BASE, AURA_BASE_LIGHT, auraEnergy, auraStep, auraTargets } from "../../../desktop/src/lib/agentAura";

afterEach(cleanup);

const CALLOUTS: AgentCoreCallout[] = [
  { id: "tools", label: "Tools", value: "50+", note: "Code, deploys, cloud, pipelines" },
  { id: "helpers", label: "Helpers at once", value: "3", note: "Parallel checks on one task" },
  { id: "connectors", label: "Connectors", value: "120+", note: "Services your admin allows" },
  { id: "watching", label: "Watching", value: "24/7", note: "Routines and watches for you" },
];

describe("Agent mark", () => {
  it("says its state in one word and is hidden from screen readers", () => {
    const { container, rerender } = render(createElement(AgentCore, { mode: "idle" }));
    const core = container.querySelector(".agent-core");
    expect(core?.getAttribute("aria-hidden")).toBe("true");
    expect(container.querySelector(".agent-core-state")?.textContent).toBe("Ready");
    rerender(createElement(AgentCore, { mode: "listening" }));
    expect(container.querySelector(".agent-core")?.getAttribute("data-mode")).toBe("listening");
    expect(container.querySelector(".agent-core-state")?.textContent).toBe("Ready");
    rerender(createElement(AgentCore, { mode: "hearing" }));
    expect(container.querySelector(".agent-core-state")?.textContent).toBe("Mic on");
  });

  it("draws the capsule alone, with no label, as the compact working mark", () => {
    const { container } = render(createElement(AgentCore, { compact: true, mode: "working" }));
    const core = container.querySelector(".agent-core-compact");
    expect(core?.tagName).toBe("SPAN");
    expect(core?.getAttribute("data-mode")).toBe("working");
    expect(core?.getAttribute("aria-hidden")).toBe("true");
    expect(container.querySelector(".agent-core-state")).toBeNull();
  });
});

describe("Agent reach line", () => {
  it("names what the Agent can reach as a labelled list, notes included for screen readers", () => {
    const { container } = render(createElement(AgentReach, { callouts: CALLOUTS }));
    expect(screen.getByLabelText("What the Agent can reach").tagName).toBe("DL");
    expect(screen.getByText("Tools")).toBeTruthy();
    expect(screen.getByText("120+")).toBeTruthy();
    expect(screen.getByText("Services your admin allows")).toBeTruthy();
    expect(container.querySelectorAll(".agent-reach-item[data-lit]")).toHaveLength(0);
  });

  it("lights only the abilities the draft would use", () => {
    const { container } = render(createElement(AgentReach, { callouts: CALLOUTS, lit: ["tools", "watching"] }));
    const lit = [...container.querySelectorAll(".agent-reach-item[data-lit] dt")].map(node => node.textContent);
    expect(lit.sort()).toEqual(["Tools", "Watching"]);
  });
});

describe("Agent aura", () => {
  it("is a decorative canvas that renders without a drawing surface", () => {
    const { container } = render(createElement("div", null, createElement(AgentAura, { mode: "listening", pulseKey: 3, lit: ["tools"] })));
    const canvas = container.querySelector("canvas.agent-aura");
    expect(canvas?.getAttribute("aria-hidden")).toBe("true");
  });

  it("uses cool colours only: no light is warmer than it is blue", () => {
    for (const [red, , blue] of [...AURA_BASE, ...AURA_BASE_LIGHT, ...Object.values(AURA_ABILITY)]) expect(red).toBeLessThan(blue);
  });

  it("keeps its own colours until a draft would use an ability, then leans toward that ability", () => {
    expect(auraTargets([])).toEqual(AURA_BASE.map(colour => [...colour]));
    const leaned = auraTargets(["connectors"]);
    leaned.forEach((colour, index) => {
      const own = AURA_BASE[index];
      const distance = (a: readonly number[], b: readonly number[]) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
      expect(distance(colour, AURA_ABILITY.connectors)).toBeLessThanOrEqual(distance(own, AURA_ABILITY.connectors));
    });
    expect(auraStep([0, 0, 0], [100, 50, 10], 0.5)).toEqual([50, 25, 5]);
    expect(auraStep([0, 0, 0], [100, 50, 10], 1)).toEqual([100, 50, 10]);
  });

  it("stands higher for a keystroke, follows the voice, breathes while working and rests when idle", () => {
    expect(auraEnergy("idle", 0, 0, 0)).toBe(0);
    expect(auraEnergy("listening", 1, 0, 0)).toBeGreaterThan(auraEnergy("listening", 0, 0, 0));
    expect(auraEnergy("listening", 0, 0, 0)).toBeGreaterThan(0);
    expect(auraEnergy("hearing", 0, 0.5, 0)).toBeGreaterThan(auraEnergy("hearing", 0, 0.1, 0));
    expect(auraEnergy("hearing", 0, 9, 0)).toBe(1);
    // With no microphone level (speech recognition gives none) the light still moves: it breathes, and lifts for each word that lands.
    expect(new Set([0, 0.3, 0.6, 0.9].map(seconds => auraEnergy("hearing", 0, 0, seconds))).size).toBeGreaterThan(1);
    expect(auraEnergy("hearing", 1, 0, 0)).toBeGreaterThan(auraEnergy("hearing", 0, 0, 0) + 0.2);
    for (const seconds of [0, 0.5, 1, 2]) expect(auraEnergy("hearing", 0, 0, seconds)).toBeGreaterThanOrEqual(0.3);
    const working = [0, 1, 2, 3].map(seconds => auraEnergy("working", 0, 0, seconds));
    expect(new Set(working).size).toBeGreaterThan(1);
    for (const value of working) { expect(value).toBeGreaterThanOrEqual(0.4); expect(value).toBeLessThanOrEqual(0.7); }
    expect(auraEnergy("listening", 5, 0, 0)).toBeLessThanOrEqual(1);
  });
});
