// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { render, screen } from "@testing-library/react";
import { MarketingAutopilot, type ChannelView } from "../MarketingAutopilot";
import { CHANNEL_IDS, CHANNELS } from "@/lib/founder/marketing/channels";
import { previewNext, readMarketingState } from "@/lib/founder/marketing/queue";
import { jobsByOwner } from "@/lib/founder/recurringWork";

describe("MarketingAutopilot", () => {
  it("previews the next slot when nothing is connected, and lists who runs recurring work", () => {
    const state = readMarketingState(null);
    const now = new Date("2026-12-06T10:00:00Z");
    const channels: ChannelView[] = CHANNEL_IDS.map((id) => ({ ...CHANNELS[id], connected: false, source: null, fields: [] }));
    render(createElement(MarketingAutopilot, { state, version: 0, channels, preview: previewNext(state, [], now), xPostsThisMonth: 0, encryption: true, jobs: jobsByOwner(), nowIso: now.toISOString() }));
    expect(screen.getByRole("heading", { name: "Waiting for a connected channel" })).toBeTruthy();
    expect(screen.getAllByText("Preview").length).toBe(3);
    expect(screen.getAllByText(/Your own approval is refused/).length).toBe(3);
    expect(screen.getByRole("heading", { name: /V19 runs it/ })).toBeTruthy();
    expect((screen.getByRole("button", { name: "Run now" }) as HTMLButtonElement).disabled).toBe(true);
  });
});
