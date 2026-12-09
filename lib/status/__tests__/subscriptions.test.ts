import { describe, expect, it } from "vitest";
import {
  fairBatch, CONFIRM_RESEND_MS, confirmEmail, decideSubscribe, incidentEmail, isActive, normalizeEmail, readComponentChoice, readSubscriber, unsubscribeHeaders, wantsNotice,
} from "../subscriptions";
import { issueStatusToken, verifyStatusToken } from "@/lib/supportAgent/tokens";

const now = new Date("2026-12-05T12:00:00Z");

describe("status subscriptions (pure)", () => {
  it("normalizes plausible addresses and refuses lists and junk", () => {
    expect(normalizeEmail("  Dana@Acme.Test ")).toBe("dana@acme.test");
    expect(normalizeEmail("a@b.co, c@d.co")).toBeNull();
    expect(normalizeEmail("not-an-email")).toBeNull();
    expect(normalizeEmail(42)).toBeNull();
    expect(normalizeEmail(`${"a".repeat(250)}@b.co`)).toBeNull();
  });

  it("reads stored state defensively", () => {
    expect(readSubscriber(null)).toEqual({ confirmedAt: null, unsubscribedAt: null, confirmSentAt: null, components: null });
    expect(readSubscriber({ statusSubscription: { confirmedAt: "nope", unsubscribedAt: 3 } })).toEqual({ confirmedAt: null, unsubscribedAt: null, confirmSentAt: null, components: null });
  });

  it("is active only when the latest confirm follows the latest unsubscribe", () => {
    expect(isActive({ confirmedAt: null, unsubscribedAt: null, confirmSentAt: null, components: null })).toBe(false);
    expect(isActive({ confirmedAt: "2026-12-01T00:00:00.000Z", unsubscribedAt: null, confirmSentAt: null, components: null })).toBe(true);
    expect(isActive({ confirmedAt: "2026-12-01T00:00:00.000Z", unsubscribedAt: "2026-12-02T00:00:00.000Z", confirmSentAt: null, components: null })).toBe(false);
    expect(isActive({ confirmedAt: "2026-12-03T00:00:00.000Z", unsubscribedAt: "2026-12-02T00:00:00.000Z", confirmSentAt: null, components: null })).toBe(true);
  });

  it("sends at most one confirm per address per window and none to active subscribers", () => {
    expect(decideSubscribe(null, now)).toBe("send_confirm");
    expect(decideSubscribe({ confirmedAt: null, unsubscribedAt: null, confirmSentAt: new Date(now.getTime() - 60_000).toISOString(), components: null }, now)).toBe("recently_sent");
    expect(decideSubscribe({ confirmedAt: null, unsubscribedAt: null, confirmSentAt: new Date(now.getTime() - CONFIRM_RESEND_MS - 1).toISOString(), components: null }, now)).toBe("send_confirm");
    expect(decideSubscribe({ confirmedAt: "2026-12-01T00:00:00.000Z", unsubscribedAt: null, confirmSentAt: null, components: null }, now)).toBe("already_subscribed");
  });

  it("writes a confirm email that says nothing is sent without the click", () => {
    const m = confirmEmail("https://visionxixlabs.com/status/subscription?confirm=t");
    expect(m.text).toContain("https://visionxixlabs.com/status/subscription?confirm=t");
    expect(m.text).toMatch(/nothing will be sent/);
  });

  it("writes incident emails with the timeline link, the update and one-click unsubscribe", () => {
    const m = incidentEmail({
      kind: "resolved",
      incident: { id: "inc_1", title: "Slow deploy approvals", impact: "major", status: "resolved", startedAt: "2026-12-05T09:30:00.000Z" },
      update: { status: "resolved", body: "Approvals are back to normal.", at: "2026-12-05T10:00:00.000Z" },
      siteUrl: "https://visionxixlabs.com",
      unsubscribeUrl: "https://visionxixlabs.com/status/subscription?unsubscribe=x",
    });
    expect(m.subject).toBe("[V19 status] Resolved: Slow deploy approvals");
    expect(m.text).toContain("Status: Resolved. Impact: Major. Started 2026-12-05 09:30 UTC.");
    expect(m.text).toContain("Approvals are back to normal.");
    expect(m.text).toContain("https://visionxixlabs.com/status/incidents/inc_1");
    expect(m.text).toContain("unsubscribe=x");
    expect(m.text).not.toMatch(/uptime|SLA|guarantee/i);
  });

  it("uses RFC 8058 one-click headers", () => {
    expect(unsubscribeHeaders("https://x.test/u?t=1")).toEqual({ "List-Unsubscribe": "<https://x.test/u?t=1>", "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" });
  });
});

describe("status tokens", () => {
  const secret = "status-test-secret-0123456789";
  it("round-trips and keeps confirm and unsubscribe tokens apart", () => {
    const c = issueStatusToken(secret, "confirm", "dana@acme.test", now);
    expect(verifyStatusToken(secret, "confirm", c, now)).toBe("dana@acme.test");
    expect(verifyStatusToken(secret, "unsubscribe", c, now)).toBeNull();
    expect(verifyStatusToken("other-secret-0123456789abc", "confirm", c, now)).toBeNull();
  });
  it("expires confirm links after 7 days but not unsubscribe links", () => {
    const later = new Date(now.getTime() + 8 * 86_400_000);
    expect(verifyStatusToken(secret, "confirm", issueStatusToken(secret, "confirm", "d@a.test", now), later)).toBeNull();
    expect(verifyStatusToken(secret, "unsubscribe", issueStatusToken(secret, "unsubscribe", "d@a.test", now), later)).toBe("d@a.test");
  });
});

describe("component choice", () => {
  it("keeps known ids in page order and treats none, all or junk as every component", () => {
    expect(readComponentChoice(["billing_plane", "nope", "outbound_channel", "billing_plane"])).toEqual(["outbound_channel", "billing_plane"]);
    expect(readComponentChoice([])).toBeNull();
    expect(readComponentChoice("billing_plane")).toBeNull();
    expect(readComponentChoice(["outbound_channel", "billing_plane", "cron_self_heal", "agi_spine", "ai_provider", "autonomy_loop"])).toBeNull();
    expect(readSubscriber({ statusSubscription: { components: ["ai_provider"] } }).components).toEqual(["ai_provider"]);
  });

  it("sends only matching notices, but general notices to everyone", () => {
    const billing = { components: ["billing_plane"] };
    expect(wantsNotice(billing, ["billing_plane", "ai_provider"])).toBe(true);
    expect(wantsNotice(billing, ["ai_provider"])).toBe(false);
    expect(wantsNotice(billing, [])).toBe(true);
    expect(wantsNotice(billing, ["unknown_component"])).toBe(true);
    expect(wantsNotice({ components: null }, ["ai_provider"])).toBe(true);
  });
});

describe("fairBatch", () => {
  const emails = Array.from({ length: 10 }, (_, i) => `p${i}@acme.test`);
  it("sends to everyone when under the limit", () => {
    expect(fairBatch(emails, 10, "k")).toEqual({ batch: emails, over: 0 });
  });
  it("counts who is left out and picks the same window for the same notice", () => {
    const a = fairBatch(emails, 4, "inc_1:opened");
    expect(a.batch).toHaveLength(4);
    expect(a.over).toBe(6);
    expect(fairBatch(emails, 4, "inc_1:opened")).toEqual(a);
    expect(new Set(a.batch).size).toBe(4);
  });
  it("does not leave out the same people for every notice", () => {
    const left = new Set<string>();
    for (let i = 0; i < 20; i++) for (const e of fairBatch(emails, 4, `inc_${i}:opened`).batch) left.add(e);
    expect(left.size).toBe(10);
  });
});
