/** @vitest-environment jsdom */
import {createElement} from "react";
import {cleanup, render, screen} from "@testing-library/react";
import {afterEach, expect, it} from "vitest";
import {SkeletonRows} from "../../../desktop/src/components/SkeletonRows";
afterEach(cleanup);

it("announces a busy status with only its label and hides the decorative bars", () => {
  const {container} = render(createElement(SkeletonRows, {label: "Loading apps"}));
  const status = screen.getByRole("status");
  expect(status.getAttribute("aria-busy")).toBe("true");
  expect(status.textContent).toBe("Loading apps");
  expect(screen.getByText("Loading apps").className).toContain("sr-only");
  const rows = container.querySelectorAll(".studio-skeleton-row");
  expect(rows).toHaveLength(5);
  rows.forEach(row => expect(row.getAttribute("aria-hidden")).toBe("true"));
});

it("renders the requested number of rows within sensible bounds", () => {
  const {container, rerender} = render(createElement(SkeletonRows, {label: "Loading", rows: 4}));
  expect(container.querySelectorAll(".studio-skeleton-row")).toHaveLength(4);
  rerender(createElement(SkeletonRows, {label: "Loading", rows: 0}));
  expect(container.querySelectorAll(".studio-skeleton-row")).toHaveLength(1);
  rerender(createElement(SkeletonRows, {label: "Loading", rows: 500}));
  expect(container.querySelectorAll(".studio-skeleton-row")).toHaveLength(12);
});
