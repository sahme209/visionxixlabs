// @vitest-environment jsdom
import { describe, expect, it, afterEach } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { createElement } from "react";
import { WaitingOnYou } from "../WaitingOnYou";

afterEach(cleanup);

describe("WaitingOnYou", () => {
  it("gives the first open tile the solid button and a clear tile none", () => {
    render(createElement(WaitingOnYou, { tiles: [
      { id: "outreach", label: "Accounts to reach out to", count: 2, detail: "1 urgent", tone: "urgent", href: "/founder/outreach", action: "Open the drafts" },
      { id: "support", label: "Customers waiting for a reply", count: 0, detail: "Nothing", tone: "clear", href: "/founder/support", action: "Reply now" },
    ] }));
    expect(screen.getByRole("heading", { name: "Waiting on you" })).toBeTruthy();
    const link = screen.getByRole("link", { name: /Open the drafts/ });
    expect(link.className).toContain("bg-white");
    expect(screen.queryByRole("link", { name: /Reply now/ })).toBeNull();
  });
  it("says nothing is waiting when every count is zero", () => {
    render(createElement(WaitingOnYou, { tiles: [{ id: "support", label: "Customers waiting for a reply", count: 0, detail: "Nothing", tone: "clear", href: "/founder/support", action: "Reply now" }] }));
    expect(screen.getByRole("heading", { name: "Nothing is waiting on you" })).toBeTruthy();
  });
});
