// @vitest-environment jsdom
import { createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

const push = vi.fn();
vi.mock("next/navigation", () => ({ usePathname: () => "/founder/workspaces/org_1", useRouter: () => ({ push, refresh: vi.fn() }) }));
import { FounderShell } from "../FounderShell";
afterEach(() => { cleanup(); push.mockReset(); });

describe("FounderShell", () => {
  it("groups the pages and marks the open one", () => {
    render(createElement(FounderShell, { email: "founder@v19.test", children: createElement("p", null, "body") }));
    const current = screen.getByRole("link", { current: "page" });
    expect(current.textContent).toContain("Workspaces");
    expect(screen.getByRole("banner").textContent).toContain("Customers/Workspaces");
    expect(screen.getByText("body")).toBeTruthy();
  });
  it("opens the command bar with ⌘K and goes to the chosen workspace search", () => {
    render(createElement(FounderShell, { email: "founder@v19.test", children: null }));
    fireEvent.keyDown(window, { key: "k", metaKey: true });
    const box = screen.getByRole("combobox", { name: "Page or workspace" });
    fireEvent.change(box, { target: { value: "dana@acme.test" } });
    expect(screen.getAllByRole("option")[0].textContent).toContain("Find workspaces matching");
    fireEvent.keyDown(box, { key: "Enter" });
    expect(push).toHaveBeenCalledWith("/founder/workspaces?q=dana%40acme.test");
    expect(screen.queryByRole("dialog", { name: "Command bar" })).toBeNull();
  });
  it("jumps to a page with g then a letter", () => {
    render(createElement(FounderShell, { email: "founder@v19.test", children: null }));
    fireEvent.keyDown(window, { key: "g" });
    fireEvent.keyDown(window, { key: "m" });
    expect(push).toHaveBeenCalledWith("/founder/money");
  });
});
