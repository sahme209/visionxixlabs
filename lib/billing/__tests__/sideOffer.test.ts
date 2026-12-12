import { describe, expect, it } from "vitest";
import { addDismissed, firstSideOffer, readDismissed, sideOffers, type SideOfferFacts } from "../sideOffer";

const packs = [
  { sku: "ai_credits_small", priceCents: 1_000, creditCents: 1_000, bonusCents: 0 },
  { sku: "ai_credits_medium", priceCents: 2_500, creditCents: 2_500, bonusCents: 0 },
  { sku: "ai_credits_large", priceCents: 10_000, creditCents: 10_000, bonusCents: 1_000 },
];
const now = new Date("2026-12-11T12:00:00Z");
const base: SideOfferFacts = { now, canManage: true, credit: null, servers: null, archive: null, liveTruth: null };

describe("side menu card", () => {
  it("shows nothing when there is no moment of need", () => {
    expect(sideOffers(base)).toEqual([]);
    expect(sideOffers({ ...base, credit: { usedCents: 500, leftCents: 50_000, packs, checkoutOpen: true } })).toEqual([]);
    expect(sideOffers({ ...base, servers: { offered: true, waitingApps: [], ownServers: 1 } })).toEqual([]);
    expect(sideOffers({ ...base, archive: { gap: null, cutoff: null } })).toEqual([]);
    expect(sideOffers({ ...base, liveTruth: { enabled: true, services: 0, withAddress: 0 } })).toEqual([]);
    expect(sideOffers({ ...base, liveTruth: { enabled: true, services: 2, withAddress: 1 } })).toEqual([]);
  });

  it("credit: says when it runs out at this month's pace, suggests the pack that covers it, own key beside", () => {
    // 10.5 days in, $21 used → $2/day; $10 left lasts ~5 days → runs out ~16 Dec; the month needs ~$41 more.
    const [card] = sideOffers({ ...base, credit: { usedCents: 2_100, leftCents: 1_000, packs, checkoutOpen: true } });
    expect(card).toMatchObject({ id: "credit_runway:2026-12", kind: "credit_runway", badge: null });
    expect(card.body).toMatch(/runs out around 16 Dec/);
    expect(card.body).toMatch(/\$\d+ more covers the rest of the month\.$/);
    expect(card.action).toEqual({ label: "Add $110 of credit for $100", href: "/control/usage-billing?tab=credits" });
    expect(card.free).toMatchObject({ label: "Or use your own AI key" });
  });

  it("credit: a used-up balance says so plainly", () => {
    const [card] = sideOffers({ ...base, credit: { usedCents: 2_100, leftCents: 0, packs, checkoutOpen: true } });
    expect(card.body).toMatch(/^Your AI credit for this month is used up/);
  });

  it("paid cards only for owners and admins, and only when checkout or the service is open", () => {
    const facts: SideOfferFacts = {
      ...base,
      credit: { usedCents: 2_100, leftCents: 0, packs, checkoutOpen: true },
      servers: { offered: true, waitingApps: ["api"], ownServers: 0 },
      archive: { gap: "Your workspace keeps audit history for 1 year.", cutoff: "2025-12-01" },
      liveTruth: { enabled: true, services: 1, withAddress: 0 },
    };
    expect(sideOffers({ ...facts, canManage: false })).toEqual([]);
    expect(sideOffers({ ...facts, credit: { ...facts.credit!, checkoutOpen: false } }).map((o) => o.kind)).not.toContain("credit_runway");
    expect(sideOffers({ ...facts, servers: { ...facts.servers!, offered: false } }).map((o) => o.kind)).not.toContain("server_gap");
  });

  it("orders cards most urgent first: credit, server, archive, then what's new", () => {
    const list = sideOffers({
      ...base,
      credit: { usedCents: 2_100, leftCents: 0, packs, checkoutOpen: true },
      servers: { offered: true, waitingApps: ["web", "api"], ownServers: 0 },
      archive: { gap: "Your workspace keeps audit history for 1 year.", cutoff: "2025-12-01" },
      liveTruth: { enabled: true, services: 3, withAddress: 0 },
    });
    expect(list.map((o) => o.kind)).toEqual(["credit_runway", "server_gap", "archive_gap", "new_feature"]);
    const server = list[1];
    expect(server.id).toBe("server_gap:api,web");
    expect(server.body).toMatch(/web and api have no server/);
    expect(server.action.label).toBe("Let V19 run one, from $29 for 30 days");
    expect(server.free?.label).toMatch(/your own server, free/);
    expect(list[2].action.label).toBe("Start the sealed archive, $290 for 12 months");
    expect(list[3]).toMatchObject({ badge: "New", title: "Live truth", free: null });
    expect(list[3].body).toMatch(/your 3 watched services are really serving/);
  });

  it("New stops being new", () => {
    expect(sideOffers({ ...base, now: new Date("2027-02-01T00:00:00Z"), liveTruth: { enabled: true, services: 1, withAddress: 0 } })).toEqual([]);
    expect(sideOffers({ ...base, liveTruth: { enabled: false, services: 1, withAddress: 0 } })).toEqual([]);
  });

  it("a dismissed card stays hidden until its facts change; at most one card is shown", () => {
    const list = sideOffers({ ...base, servers: { offered: true, waitingApps: ["api"], ownServers: 1 }, liveTruth: { enabled: true, services: 1, withAddress: 0 } });
    const stored = addDismissed(null, list[0].id);
    expect(firstSideOffer(list, readDismissed(stored))?.kind).toBe("new_feature");
    const changed = sideOffers({ ...base, servers: { offered: true, waitingApps: ["api", "web"], ownServers: 1 } });
    expect(firstSideOffer(changed, readDismissed(stored))?.id).toBe("server_gap:api,web");
    expect(firstSideOffer([], new Set())).toBeNull();
  });

  it("dismissal storage tolerates junk and keeps the newest 50", () => {
    expect(readDismissed("not json")).toEqual(new Set());
    expect(readDismissed(JSON.stringify([1, "a", null]))).toEqual(new Set(["a"]));
    let raw: string | null = null;
    for (let i = 0; i < 60; i++) raw = addDismissed(raw, `id${i}`);
    const kept = readDismissed(raw);
    expect(kept.size).toBe(50);
    expect(kept.has("id59")).toBe(true);
    expect(kept.has("id0")).toBe(false);
  });
});
