// @vitest-environment jsdom
import { createElement } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { NextMovesPanel } from "../NextMoves";
import { trendSeries } from "@/lib/founder/trends";
afterEach(cleanup);

describe("NextMovesPanel", () => {
  it("lists the founder's moves in order with their links, and what V19 is doing", () => {
    render(createElement(NextMovesPanel, {
      moves: {
        you: [{ id: "a", who: "you", priority: 1, area: "revenue", title: "Win the first paying customer", detail: "Nothing collected yet.", href: "/founder/funnel?stage=active", hrefLabel: "Best prospects" }],
        v19: [{ id: "b", who: "v19", priority: 1, area: "activation", title: "Reminding 2 stalled workspaces to finish setup", detail: "…" }],
      },
      trends: [trendSeries("workspaces", "New workspaces", [], new Date("2026-12-03T00:00:00Z"))],
    }));
    expect(screen.getByRole("heading", { name: "What to do next" })).toBeTruthy();
    expect(screen.getByText("Do first")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Best prospects" }).getAttribute("href")).toBe("/founder/funnel?stage=active");
    expect(screen.getByText("Reminding 2 stalled workspaces to finish setup")).toBeTruthy();
    expect(screen.getByText("Too little history for a trend line yet.")).toBeTruthy();
  });
  it("makes the first move a solid button and the rest outlined ones", () => {
    const mv = (id: string, label: string) => ({ id, who: "you" as const, priority: 2 as const, area: "revenue" as const, title: id, detail: "…", href: `/founder/${id}`, hrefLabel: label });
    render(createElement(NextMovesPanel, { moves: { you: [mv("a", "First"), mv("b", "Second")], v19: [] }, trends: null }));
    expect(screen.getByRole("link", { name: "First" }).className).toContain("bg-white text-black");
    expect(screen.getByRole("link", { name: "Second" }).className).toContain("border-white/15");
  });
  it("says when the records could not be read instead of guessing", () => {
    render(createElement(NextMovesPanel, { moves: null, trends: null }));
    expect(screen.getByRole("status").textContent).toContain("could not be read");
  });
});
