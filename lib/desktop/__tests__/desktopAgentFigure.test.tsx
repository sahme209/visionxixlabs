// @vitest-environment jsdom
import { createElement } from "react";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { AgentFigure, agentFigureState } from "../../../desktop/src/components/AgentFigure";

afterEach(cleanup);

describe("Agent figure (capsule)", () => {
  it("maps fleet status to figure states", () => {
    expect(agentFigureState(null)).toBe("idle");
    expect(agentFigureState({ state: "idle", detail: "Ready" })).toBe("idle");
    expect(agentFigureState({ state: "working", detail: "Thinking…" })).toBe("thinking");
    expect(agentFigureState({ state: "working", detail: "Searching the web" })).toBe("working");
    expect(agentFigureState({ state: "needs_you", detail: "Waiting for your approval" })).toBe("waiting");
    expect(agentFigureState({ state: "needs_you", detail: "The last request needs attention" })).toBe("blocked");
  });

  it("draws the capsule on its track with one light, hidden from screen readers unless labelled", () => {
    const { container } = render(createElement(AgentFigure, { state: "working" }));
    const svg = container.querySelector("svg")!;
    expect(svg.getAttribute("viewBox")).toBe("0 0 32 32");
    expect(svg.getAttribute("aria-hidden")).toBe("true");
    expect(svg.getAttribute("data-state")).toBe("working");
    expect(container.querySelector(".agent-figure-capsule")?.getAttribute("rx")).toBe("6");
    expect(container.querySelectorAll(".agent-figure-light")).toHaveLength(1);
    expect(container.querySelectorAll(".agent-figure-track")).toHaveLength(2);
    render(createElement(AgentFigure, { state: "waiting", size: 32, label: "Waiting for your approval" }));
    expect(screen.getByRole("img", { name: "Waiting for your approval" }).getAttribute("width")).toBe("32");
  });

  it("parks the light at the front while waiting and stops it when blocked", () => {
    const { container, rerender } = render(createElement(AgentFigure, { state: "waiting" }));
    expect(container.querySelector("circle.agent-figure-light")?.getAttribute("cx")).toBe("20.5");
    rerender(createElement(AgentFigure, { state: "blocked" }));
    expect(container.querySelector("circle.agent-figure-light")?.getAttribute("cx")).toBe("11.5");
  });

  it("uses only the agreed state colours and turns every loop off for reduced motion", () => {
    const css = readFileSync(join(process.cwd(), "desktop/src/components/AgentFigure.css"), "utf8");
    for (const colour of ["#6aa8ff", "#e3b655", "#3ecf8e", "#f0616d"]) expect(css).toContain(colour);
    expect(css).toMatch(/@media \(prefers-reduced-motion: reduce\)[\s\S]*animation: none/);
    expect(css).toContain("cubic-bezier(.2, 0, 0, 1)");
  });
});
