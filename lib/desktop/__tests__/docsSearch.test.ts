/** @vitest-environment jsdom */
/** DC03: desktop Documentation search matches guide titles, headings and body text. */
import { createElement } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
vi.mock("../../../desktop/src/lib/notifications", () => ({ openExternal: vi.fn() }));
import { DocsView } from "../../../desktop/src/views/DocsView";
import { searchDocs, tokenize } from "../docsSearch";

afterEach(() => cleanup());

it.each(["freeze", "rollback", "Rollback", "audit export", "idempotency"])("finds public guides for the core word %s", (q) => {
  const results = searchDocs(q);
  expect(results.length).toBeGreaterThan(0);
  for (const r of results) expect(r.href.startsWith("/docs")).toBe(true);
});

it("requires every word, ranks title hits first and ignores punctuation-only queries", () => {
  expect(searchDocs("rollback zzzqqq-not-a-word")).toEqual([]);
  expect(tokenize("  !! ")).toEqual([]);
  expect(searchDocs("  ")).toEqual([]);
  const [top] = searchDocs("rollback");
  expect(top.matchedIn === "title" || top.title.toLowerCase().includes("rollback")).toBe(true);
});

it("shows matching sections instead of 'No matching guides' for freeze and rollback in the desktop view", () => {
  render(createElement(DocsView, { onNavigate: vi.fn() }));
  const search = screen.getByRole("searchbox", { name: "Search documentation" });
  for (const word of ["freeze", "rollback"]) {
    fireEvent.change(search, { target: { value: word } });
    const index = within(screen.getByRole("navigation", { name: "Documentation guides" }));
    expect(index.queryByText("No matching guides.")).toBeNull();
    expect(index.getAllByRole("link").length).toBeGreaterThan(0);
  }
  fireEvent.change(search, { target: { value: "zzzqqq" } });
  expect(screen.getByText("No matching guides.")).toBeTruthy();
});
