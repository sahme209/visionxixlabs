// @vitest-environment jsdom
import { createElement } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import { DependencyBoardView } from "../DependencyBoard";
import { DEPENDENCIES, dependencyBoard } from "@/lib/founder/dependencies";
afterEach(cleanup);

describe("DependencyBoardView", () => {
  it("leads with the steps that matter now and shows a lane per item", () => {
    render(createElement(DependencyBoardView, { board: dependencyBoard(DEPENDENCIES, new Date("2026-12-07T15:00:00Z")) }));
    expect(screen.getByRole("heading", { level: 1, name: "Outside dependencies" })).toBeTruthy();
    const next = screen.getByRole("region", { name: "Do next" });
    const first = within(next).getAllByRole("listitem")[0];
    expect(first.textContent).toContain("Within 30 days");
    expect(first.textContent).toContain("in 6 days");
    const runsOn = screen.getByRole("region", { name: "What V19 runs on" });
    expect(within(runsOn).getAllByRole("img", { name: "Ours is being built" }).length).toBeGreaterThan(0);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("links a step to the page where it is taken", () => {
    render(createElement(DependencyBoardView, { board: dependencyBoard(DEPENDENCIES, new Date("2026-12-07T15:00:00Z")) }));
    const next = screen.getByRole("region", { name: "Do next" });
    expect(within(next).getByRole("link", { name: "Open V19 Secrets" }).getAttribute("href")).toBe("/control/secrets");
  });

  it("warns when the map is out of date", () => {
    render(createElement(DependencyBoardView, { board: dependencyBoard(DEPENDENCIES, new Date("2027-02-01T12:00:00Z")) }));
    expect(screen.getByRole("alert").textContent).toContain("monthly check is overdue");
  });
});
