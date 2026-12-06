import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { OutreachQueueView } from "../OutreachQueue";
import { outreachQueue } from "@/lib/founder/outreachQueue";
import { workspaceProfile, type ProfileInput } from "@/lib/founder/workspaceLookup";

const now = new Date("2026-12-05T12:00:00Z");
const ago = (d: number) => new Date(now.getTime() - d * 86_400_000).toISOString();
const input = (over: Partial<ProfileInput> = {}): ProfileInput => ({
  organizationId: "org_quiet1", plan: { tier: "pro", status: "active", trialEndsAt: null, currentPeriodEndsAt: null, cancelAtPeriodEnd: false, stripeCustomerId: null },
  members: [{ email: "dana@acme.test", name: "Dana Lee", role: "owner", joinedAt: ago(90), accepted: true }], invoices: [],
  deployments: [{ repository: "acme/api", conclusion: "success", status: "completed", at: ago(25) }], deployments30: 0, failedDeployments30: 0, aiCalls30: 0,
  lastActiveAt: ago(20), openIncidents: [], negativeFeedback30: 0, automatic: [], testMode: false, payments: [], support: [], ...over,
});
const html = (q: Parameters<typeof OutreachQueueView>[0]["queue"]) => renderToStaticMarkup(createElement(OutreachQueueView, { queue: q }));

describe("Reach out today page", () => {
  it("shows each account with its link, draft and one primary button", () => {
    const out = html(outreachQueue([workspaceProfile(input(), now)], now, 2));
    expect(out).toContain("Reach out today");
    expect(out).toContain('href="/founder/workspaces/org_quiet1"');
    expect(out).toContain("Read the draft to dana@acme.test");
    expect(out).toContain("Open the draft in email");
    expect(out).toMatch(/class="mt-3 [^"]*bg-white text-black/);
    expect(out).toContain("2 more accounts show warning signs");
  });
  it("says so plainly when nobody needs a note, and when the records cannot be read", () => {
    expect(html(outreachQueue([], now))).toContain("Nobody needs a personal note today");
    expect(html(null)).toContain("could not be read right now");
  });
});

describe("Reach out today: did your notes work", () => {
  it("shows how many notes were followed by a change, with each account", () => {
    const out = renderToStaticMarkup(createElement(OutreachQueueView, { queue: outreachQueue([], now), outcomes: { notes: 2, worked: 1, rows: [
      { organizationId: "org_back12", action: "quiet-paying", contactedAt: ago(3), kind: "back" },
      { organizationId: "org_wait34", action: "payment", contactedAt: ago(5), kind: "waiting" },
    ] } }));
    expect(out).toContain("Did your notes work?");
    expect(out).toContain("1 of 2 notes in the last 30 days was followed by the change you wanted.");
    expect(out).toContain("Active again after your note");
    expect(out).toContain('href="/founder/workspaces/org_wait34"');
    expect(out).toContain("not proof the note caused it");
  });
});
