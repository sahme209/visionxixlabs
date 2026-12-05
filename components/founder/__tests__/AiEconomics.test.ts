// @vitest-environment jsdom
import { createElement } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import { AiEconomicsView } from "../AiEconomics";
import { aiEconomics } from "@/lib/founder/aiEconomics";
afterEach(cleanup);

const now = new Date("2026-12-05T12:00:00Z");

describe("AiEconomicsView", () => {
  it("shows margin, models and the workspaces losing money", () => {
    const ai = aiEconomics([
      { org: "org_paid_abc123", model: "gpt-x", at: "2026-12-04T10:00:00Z", costCents: 100, billedCents: 150, status: "settled", tokens: 1000 },
      { org: "org_loss_def456", model: "claude-y", at: "2026-12-03T10:00:00Z", costCents: 400, billedCents: 0, status: "pending", tokens: 2000 },
    ], now);
    render(createElement(AiEconomicsView, { data: { ai, capped: false } }));
    expect(screen.getByRole("heading", { level: 1, name: "AI margins" })).toBeTruthy();
    expect(within(screen.getByRole("region", { name: "Last 30 days" })).getByText("-233%")).toBeTruthy();
    const models = screen.getByRole("region", { name: "By model" });
    expect(within(models).getByRole("rowheader", { name: "claude-y" })).toBeTruthy();
    const losing = screen.getByRole("region", { name: "Workspaces that cost more than they paid" });
    expect(within(losing).getByRole("link", { name: "Workspace …def456" }).getAttribute("href")).toBe("/founder/workspaces/org_loss_def456");
    expect(within(losing).getByText("−$4.00")).toBeTruthy();
    expect(screen.getByText(/still wait for the provider's final cost/)).toBeTruthy();
  });

  it("says when records could not be read or nothing happened", () => {
    render(createElement(AiEconomicsView, { data: null }));
    expect(screen.getByRole("status").textContent).toContain("could not be read");
    cleanup();
    render(createElement(AiEconomicsView, { data: { ai: aiEconomics([], now), capped: true } }));
    expect(screen.getByText("No AI call in the last 30 days.")).toBeTruthy();
    expect(screen.getByRole("note").textContent).toContain("100,000");
  });
});
