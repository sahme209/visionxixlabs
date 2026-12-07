/** @vitest-environment jsdom */
import { createElement } from "react";
import { afterEach, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { CraftEmpty } from "../../../desktop/src/components/CraftEmpty";

afterEach(cleanup);

it("announces a page-sized empty state with one title, one sentence and one action", () => {
  const { container } = render(createElement(CraftEmpty, { figure: "repositories", title: "No repositories registered yet", action: createElement("button", { type: "button" }, "Register a repository") }, "Register each one V19 should govern."));
  const status = screen.getByRole("status");
  expect(status.textContent).toContain("No repositories registered yet");
  expect(status.textContent).toContain("Register each one V19 should govern.");
  expect(screen.getAllByRole("button")).toHaveLength(1);
  // The drawing is decoration: assistive technology reads the title instead.
  expect(container.querySelector("svg")?.getAttribute("aria-hidden")).toBe("true");
});

it("draws a figure for every kind of page", () => {
  for (const figure of ["repositories", "tickets", "changes"] as const) {
    const { container } = render(createElement(CraftEmpty, { figure, title: "Nothing here" }));
    expect(container.querySelectorAll("svg > *").length).toBeGreaterThan(2);
    cleanup();
  }
});
