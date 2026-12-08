// @vitest-environment jsdom
import { createElement } from "react";
import { afterEach, beforeAll, expect, it } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { ProductChapters } from "@/components/marketing/ProductChapters";

const chapters = [{ id: "one", label: "One" }, { id: "two", label: "Two" }, { id: "three", label: "Three" }];
const view = () => render(createElement(ProductChapters, { label: "Parts", chapters, children: [createElement("p", { key: 1 }, "First part"), createElement("p", { key: 2 }, "Second part"), createElement("p", { key: 3 }, "Third part")] }));

beforeAll(() => { Element.prototype.scrollIntoView = () => {}; });
afterEach(() => { cleanup(); window.history.replaceState(null, "", "/"); });

it("shows one part at a time and keeps the others in the page", () => {
  view();
  expect(screen.getAllByRole("tab")).toHaveLength(3);
  expect(screen.getByRole("tab", { name: "One" }).getAttribute("aria-selected")).toBe("true");
  expect(screen.getByText("First part").closest("[role=tabpanel]")!.hasAttribute("hidden")).toBe(false);
  expect(screen.getByText("Second part").closest("[role=tabpanel]")!.hasAttribute("hidden")).toBe(true);
  fireEvent.click(screen.getByRole("tab", { name: "Two" }));
  expect(screen.getByText("Second part").closest("[role=tabpanel]")!.hasAttribute("hidden")).toBe(false);
  expect(screen.getByText("First part").closest("[role=tabpanel]")!.hasAttribute("hidden")).toBe(true);
});

it("moves between parts with the arrow keys", () => {
  view();
  fireEvent.keyDown(screen.getByRole("tablist"), { key: "ArrowLeft" });
  expect(screen.getByRole("tab", { name: "Three" }).getAttribute("aria-selected")).toBe("true");
  expect(document.activeElement).toBe(screen.getByRole("tab", { name: "Three" }));
  fireEvent.keyDown(screen.getByRole("tablist"), { key: "Home" });
  expect(screen.getByRole("tab", { name: "One" }).getAttribute("aria-selected")).toBe("true");
});

it("opens the part named in the address, on load and when it changes", async () => {
  window.history.replaceState(null, "", "/#three");
  view();
  await waitFor(() => expect(screen.getByRole("tab", { name: "Three" }).getAttribute("aria-selected")).toBe("true"));
  act(() => { window.history.replaceState(null, "", "/#two"); window.dispatchEvent(new HashChangeEvent("hashchange")); });
  expect(screen.getByRole("tab", { name: "Two" }).getAttribute("aria-selected")).toBe("true");
});

it("opens a part when a link to it is clicked anywhere on the page", () => {
  view();
  const link = document.createElement("a");
  link.setAttribute("href", "#two");
  document.body.appendChild(link);
  fireEvent.click(link);
  expect(screen.getByRole("tab", { name: "Two" }).getAttribute("aria-selected")).toBe("true");
  expect(window.location.hash).toBe("#two");
  link.remove();
});
