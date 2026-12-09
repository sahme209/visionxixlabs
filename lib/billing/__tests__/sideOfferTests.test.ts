import { describe, expect, it } from "vitest";
import { sideOffers, type SideOfferFacts } from "../sideOffer";

const now = new Date("2026-12-11T12:00:00Z");
const base: SideOfferFacts = { now, canManage: true, credit: null, servers: null, archive: null, liveTruth: null };
const tests = (t: Partial<NonNullable<SideOfferFacts["tests"]>>): SideOfferFacts => ({ ...base, tests: { waitingRepos: ["acme/web"], ciServers: 0, servers: 0, managedOffered: false, ...t } });

describe("side menu card: tests waiting for a runner", () => {
  it("shows nothing without waiting tests, with a test server, for members, or when unread", () => {
    expect(sideOffers(tests({ waitingRepos: [] }))).toEqual([]);
    expect(sideOffers(tests({ ciServers: 1 }))).toEqual([]);
    expect(sideOffers({ ...tests({}), canManage: false })).toEqual([]);
    expect(sideOffers({ ...base, tests: null })).toEqual([]);
  });

  it("with a server already: the free step only", () => {
    const [card] = sideOffers(tests({ servers: 2 }));
    expect(card).toMatchObject({ id: "tests_waiting:acme/web", kind: "tests_waiting", badge: null, free: null });
    expect(card.body).toBe("Tests on acme/web have no V19 runner, so they wait and are dropped after 6 hours. Turn on test jobs on one of your servers; it's free.");
    expect(card.action).toEqual({ label: "Turn on test jobs", href: "/control/runners" });
  });

  it("no server: V19-run server with its price, own server free right under it", () => {
    const [card] = sideOffers(tests({ waitingRepos: ["b/b", "a/a", "c/c"], managedOffered: true }));
    expect(card.id).toBe("tests_waiting:a/a,b/b,c/c");
    expect(card.body).toMatch(/^Tests on a\/a, b\/b and 1 more have no V19 runner/);
    expect(card.action).toEqual({ label: "Let V19 run a server, from $29 for 30 days", href: "/control/hosting#v19-servers" });
    expect(card.free).toEqual({ label: "Or add your own server, free", href: "/control/hosting" });
  });

  it("no server and V19-run servers not on sale: no price at all", () => {
    const [card] = sideOffers(tests({}));
    expect(card.action).toEqual({ label: "Add a server", href: "/control/hosting" });
    expect(JSON.stringify(card)).not.toMatch(/\$/);
  });
});
