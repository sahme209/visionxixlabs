/** @vitest-environment jsdom */
import { createElement } from "react";
import { afterEach, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { ArchitectureMap } from "../ArchitectureMap";
afterEach(cleanup);
it("selects a part, explains it and links its guide; a text version lists every part", () => {
  render(createElement(ArchitectureMap));
  expect(screen.getByRole("link", { name: "Permissions model →" }).getAttribute("href")).toBe("/docs/permissions-model");
  fireEvent.click(screen.getByRole("button", { name: /^Batch orchestration/ }));
  expect(screen.getByRole("link", { name: "Batch providers →" }).getAttribute("href")).toBe("/docs/batch-providers");
  expect(document.body.textContent).toContain("run, pause and resume their jobs from Batches with a recorded reason");
  fireEvent.keyDown(screen.getByRole("button", { name: /^External agents/ }), { key: "Enter" });
  expect(screen.getByRole("button", { name: /^External agents/ }).getAttribute("aria-pressed")).toBe("true");
  expect(screen.getAllByRole("listitem")).toHaveLength(9);
});
