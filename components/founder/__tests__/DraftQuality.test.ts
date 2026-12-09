// @vitest-environment jsdom
import { createElement } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import { DraftQualityView } from "../DraftQuality";
import { draftQuality, editStats, wordDiff, type QualityEvent } from "@/lib/founder/draftQuality";
import { BTN_PRIMARY, BTN_SECONDARY } from "../buttons";
afterEach(cleanup);

const now = new Date("2026-12-08T12:00:00Z");
const stats = editStats("We will look at it today.", "We will check it today, Dana.");
const events: QualityEvent[] = [
  { kind: "drafted", at: "2026-12-07T10:00:00Z", accepted: true, reason: null },
  { kind: "drafted", at: "2026-12-07T10:00:00Z", accepted: false, reason: "forbidden_claim" },
  { kind: "sent", at: "2026-12-07T11:00:00Z", leadId: "lead_1", stats },
];

describe("DraftQualityView", () => {
  it("leads with the headline and the download, shows buckets, refusals and the diff", () => {
    render(createElement(DraftQualityView, { data: { quality: draftQuality(events, now), recent: [{ leadId: "lead_1", sentAt: "2026-12-07T11:00:00Z", stats, diff: wordDiff("We will look at it today.", "We will check it today, Dana.") }], capped: false, pairs: 1 } }));
    expect(screen.getByRole("heading", { level: 2, name: /0% of the 1 reply you sent/ })).toBeTruthy();
    const dl = screen.getByRole("link", { name: "Download training pairs (JSONL)" });
    expect(dl.getAttribute("href")).toBe("/api/founder/support-training-pairs");
    expect(dl.className).toBe(BTN_PRIMARY);
    expect(screen.getByText(/makes a promise V19 Support never makes/)).toBeTruthy();
    const recent = screen.getByRole("region", { name: /Latest replies/ });
    expect(within(recent).getByText(/Heavy edit, 50% of words changed/)).toBeTruthy();
    expect(recent.querySelector("del")?.textContent).toContain("look at");
    expect(recent.querySelector("ins")?.textContent).toContain("check");
    expect(within(recent).getByRole("link", { name: "Open the conversation" }).getAttribute("href")).toBe("/founder/support/lead_1");
  });
  it("says when there is nothing yet, keeps the download quiet without pairs, and admits an unreadable state", () => {
    render(createElement(DraftQualityView, { data: { quality: draftQuality([], now), recent: [], capped: false, pairs: 0 } }));
    expect(screen.getByText(/has not drafted a reply/)).toBeTruthy();
    expect(screen.getByRole("link", { name: "Download training pairs (JSONL)" }).className).toBe(BTN_SECONDARY);
    expect(screen.getByText(/No reply has been sent from a V19 AI draft/)).toBeTruthy();
    cleanup();
    render(createElement(DraftQualityView, { data: null }));
    expect(screen.getByRole("status").textContent).toMatch(/could not be read/);
  });
});
