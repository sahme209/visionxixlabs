// @vitest-environment jsdom
import { createElement } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import { ChannelQualityView } from "../ChannelQuality";
import { channelQuality } from "@/lib/founder/channelQuality";
afterEach(cleanup);

describe("ChannelQualityView", () => {
  it("shows channels with deployments, payers and money, and names the best one", () => {
    const data = channelQuality([{ userId: "u1", at: "2026-11-01T00:00:00.000Z", channel: "search", landing: "/compare/harness", campaign: null }], new Map([["u1", { workspace: true, deployed: true, paying: true, paidCents: 4_900 }]]), 180);
    render(createElement(ChannelQualityView, { data }));
    const table = screen.getByRole("table");
    expect(within(table).getByRole("link", { name: "Search" }).getAttribute("href")).toBe("/founder/funnel?channel=search");
    expect(within(table).getByText("$49")).toBeTruthy();
    expect(screen.getByText("Search has brought the most paying customers so far (1).")).toBeTruthy();
    expect(screen.getByText("/compare/harness")).toBeTruthy();
    expect(screen.getByText(/No campaign tags recorded yet/)).toBeTruthy();
    expect(screen.getByRole("heading", { name: "What to do" })).toBeTruthy();
    expect(screen.getByText("Not enough sign-ups per channel to compare yet")).toBeTruthy();
  });

  it("says when sources could not be read or none are recorded", () => {
    render(createElement(ChannelQualityView, { data: null }));
    expect(screen.getByRole("status").textContent).toContain("could not be read");
    cleanup();
    render(createElement(ChannelQualityView, { data: channelQuality([], new Map(), 180) }));
    expect(screen.getByText(/No sign-up sources recorded in the last 180 days/)).toBeTruthy();
  });
});
