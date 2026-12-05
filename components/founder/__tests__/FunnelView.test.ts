// @vitest-environment jsdom
import { createElement } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import { FunnelView } from "../FunnelView";
import { funnelReport, type WorkspaceFacts } from "@/lib/founder/funnelStages";
afterEach(cleanup);

const NOW = new Date("2026-12-03T12:00:00Z");
const ago = (d: number) => new Date(NOW.getTime() - d * 86_400_000).toISOString();
const ws = (id: string, o: Partial<WorkspaceFacts> = {}): WorkspaceFacts => ({ organizationId: id, createdAt: ago(10), firstRepoAt: null, firstDeployAt: null, lastActiveAt: null, paying: false, firstPaidAt: null, channel: null, nudges: [], ...o });

describe("FunnelView", () => {
  it("links each stage and channel to its accounts, and each account to its workspace", () => {
    const facts = [ws("org_aaaaaa111111", { createdAt: ago(5), channel: "search" }), ws("org_bbbbbb222222", { firstRepoAt: ago(9), firstDeployAt: ago(8), lastActiveAt: ago(1) })];
    const filter = { stage: "no_repository" as const, channel: null };
    render(createElement(FunnelView, { report: funnelReport(facts, NOW, { filter }), trends: null, filter }));
    const stages = screen.getByRole("navigation", { name: "Funnel stages" });
    expect(within(stages).getByRole("link", { name: /Repository, no deployment/ }).getAttribute("href")).toBe("/founder/funnel?stage=no_deployment");
    expect(within(stages).getByRole("link", { name: /Set up, no repository/ }).getAttribute("aria-current")).toBe("true");
    expect(within(screen.getByRole("navigation", { name: "Sign-up channel" })).getByRole("link", { name: "Search (1)" }).getAttribute("href")).toBe("/founder/funnel?stage=no_repository&channel=search");
    expect(within(screen.getByRole("navigation", { name: "Sign-up channel" })).getByRole("link", { name: "Not recorded (1)" })).toBeTruthy();
    const table = screen.getByRole("table");
    expect(within(table).getByRole("link", { name: "Workspace …111111" }).getAttribute("href")).toBe("/founder/workspaces/org_aaaaaa111111");
    expect(within(table).getByText("V19 emails the owners on its next daily run.")).toBeTruthy();
    expect(within(table).queryByText("Workspace …222222")).toBeNull();
  });
  it("says when the funnel could not be read or is empty", () => {
    render(createElement(FunnelView, { report: null, trends: null, filter: {} }));
    expect(screen.getByRole("status").textContent).toContain("could not be read");
    cleanup();
    render(createElement(FunnelView, { report: funnelReport([], NOW), trends: null, filter: {} }));
    expect(screen.getByText(/No workspaces yet/)).toBeTruthy();
  });
});
