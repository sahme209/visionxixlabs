import { describe, expect, it } from "vitest";
import { issuePageToken, verifyPageToken } from "@/lib/watch/watchPageTokens";
import {
  decideSubscribe, headlineWithIncidents, incidentAtomFeed, incidentEmailText, normalizeEmail, publicIncidents, readUpdates, validateIncident, validateUpdate, MAX_UPDATES,
} from "../watchPageIncidents";

const now = new Date("2026-12-12T12:00:00Z");
const SECRET = "test-secret-0123456789";

describe("validateIncident", () => {
  it("accepts the page's own services and defaults to investigating", () => {
    const r = validateIncident({ title: "Checkout slow", impact: "minor", serviceIds: ["a"], message: "Looking into it" }, ["a", "b"]);
    expect(r).toEqual({ ok: true, value: { title: "Checkout slow", impact: "minor", serviceIds: ["a"], state: "investigating", body: "Looking into it" } });
  });
  it("refuses services from elsewhere, bad impact, empty text and multi-line titles", () => {
    expect(validateIncident({ title: "x", impact: "minor", serviceIds: ["z"], message: "m" }, ["a"])).toEqual({ ok: false, error: "services_invalid" });
    expect(validateIncident({ title: "x", impact: "huge", serviceIds: ["a"], message: "m" }, ["a"])).toEqual({ ok: false, error: "impact_invalid" });
    expect(validateIncident({ title: "x", impact: "minor", serviceIds: ["a"], message: "  " }, ["a"])).toEqual({ ok: false, error: "message_invalid" });
    expect(validateIncident({ title: "a\nb", impact: "minor", serviceIds: ["a"], message: "m" }, ["a"])).toEqual({ ok: false, error: "title_invalid" });
  });
});

describe("validateUpdate", () => {
  it("refuses updates on a resolved incident and past the limit", () => {
    expect(validateUpdate({ state: "monitoring", message: "ok" }, { resolved: true, updates: 1 })).toEqual({ ok: false, error: "already_resolved" });
    expect(validateUpdate({ state: "monitoring", message: "ok" }, { resolved: false, updates: MAX_UPDATES })).toEqual({ ok: false, error: "too_many_updates" });
    expect(validateUpdate({ state: "fixed", message: "ok" }, { resolved: false, updates: 1 })).toEqual({ ok: false, error: "state_invalid" });
    expect(validateUpdate({ state: "resolved", message: "All good" }, { resolved: false, updates: 1 })).toEqual({ ok: true, value: { state: "resolved", body: "All good" } });
  });
});

describe("publicIncidents and headline", () => {
  const row = (id: string, startedAt: string, resolvedAt: string | null, impact = "minor") => ({ id, title: id, impact, state: resolvedAt ? "resolved" : "investigating", serviceIds: ["a", "gone"], updates: [{ at: startedAt, state: "investigating", body: "b" }, { bad: true }], startedAt: new Date(startedAt), resolvedAt: resolvedAt ? new Date(resolvedAt) : null });
  it("splits open from recent past, names services, drops unknown ones and old incidents", () => {
    const r = publicIncidents([row("old", "2026-11-01T00:00:00Z", "2026-11-02T00:00:00Z"), row("past", "2026-12-10T00:00:00Z", "2026-12-10T02:00:00Z"), row("open", "2026-12-12T10:00:00Z", null)], new Map([["a", "API"]]), now);
    expect(r.open.map((i) => i.id)).toEqual(["open"]);
    expect(r.past.map((i) => i.id)).toEqual(["past"]);
    expect(r.open[0].services).toEqual(["API"]);
    expect(r.open[0].updates).toHaveLength(1);
  });
  it("never says operational with an open incident", () => {
    const open = publicIncidents([row("o", "2026-12-12T10:00:00Z", null)], new Map(), now).open;
    expect(headlineWithIncidents("operational", open)).toBe("degraded");
    expect(headlineWithIncidents("unknown", open)).toBe("degraded");
    expect(headlineWithIncidents("operational", publicIncidents([row("m", "2026-12-12T10:00:00Z", null, "major")], new Map(), now).open)).toBe("down");
    expect(headlineWithIncidents("operational", [])).toBe("operational");
  });
});

describe("feed and emails", () => {
  it("escapes what people typed in the Atom feed", () => {
    const xml = incidentAtomFeed({ title: "A&B", pageUrl: "https://x.test/watch/ab", incidents: [{ id: "i1", title: "<script>", impact: "minor", state: "investigating", services: [], startedAt: "2026-12-12T10:00:00.000Z", resolvedAt: null, updates: [{ at: "2026-12-12T10:00:00.000Z", state: "investigating", body: "a < b" }] }], now });
    expect(xml).toContain("A&amp;B incidents");
    expect(xml).toContain("&lt;script&gt;");
    expect(xml).not.toContain("<script>");
  });
  it("puts the unsubscribe link in every incident email", () => {
    const m = incidentEmailText({ pageTitle: "Acme", pageUrl: "u", incident: { title: "T", impact: "major", services: ["API"] }, update: { at: now.toISOString(), state: "resolved", body: "Fixed" }, opened: false, unsubscribeUrl: "UNSUB" });
    expect(m.subject).toBe("[Acme] Resolved: T");
    expect(m.text).toContain("UNSUB");
    expect(m.text).toContain("Major impact on API.");
  });
});

describe("subscriptions", () => {
  it("normalizes email and refuses junk", () => {
    expect(normalizeEmail(" Dana@Example.COM ")).toBe("dana@example.com");
    expect(normalizeEmail("not an email")).toBeNull();
  });
  it("sends a confirm only when needed and not twice in ten minutes", () => {
    expect(decideSubscribe(null, now)).toBe("send_confirm");
    expect(decideSubscribe({ confirmedAt: now, unsubscribedAt: null, confirmSentAt: null }, now)).toBe("quiet");
    expect(decideSubscribe({ confirmedAt: null, unsubscribedAt: null, confirmSentAt: new Date(now.getTime() - 60_000) }, now)).toBe("quiet");
    expect(decideSubscribe({ confirmedAt: now, unsubscribedAt: now, confirmSentAt: null }, now)).toBe("send_confirm");
  });
  it("tokens name one page, one kind, and expire", () => {
    const t = issuePageToken(SECRET, "confirm", "page1", "a@b.co", now);
    expect(verifyPageToken(SECRET, "confirm", t, now)).toEqual({ pageId: "page1", email: "a@b.co" });
    expect(verifyPageToken(SECRET, "unsubscribe", t, now)).toBeNull();
    expect(verifyPageToken("other-secret-0123456", "confirm", t, now)).toBeNull();
    expect(verifyPageToken(SECRET, "confirm", t, new Date(now.getTime() + 8 * 86_400_000))).toBeNull();
    expect(verifyPageToken(SECRET, "confirm", `${t}x`, now)).toBeNull();
  });
  it("readUpdates drops malformed entries", () => {
    expect(readUpdates([{ at: "nope", state: "investigating", body: "b" }, { at: now.toISOString(), state: "resolved", body: "ok" }])).toEqual([{ at: now.toISOString(), state: "resolved", body: "ok" }]);
  });
});
