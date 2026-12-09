import { describe, expect, it } from "vitest";
import { keyScopeUse, narrowerScopes, scopeUseLine } from "../keyScopeUse";
import { keyNeeds, buildKeyLifelines, type KlKey } from "../keyLifelines";

const DAY = 86_400_000;
const now = Date.parse("2026-12-09T12:00:00Z");
const created = new Date(now - 120 * DAY).toISOString();
const at = (d: number) => new Date(now - d * DAY).toISOString();

describe("keyScopeUse", () => {
  it("names held permissions with no recorded use and the narrowest list that keeps every call working", () => {
    const u = keyScopeUse({ scopes: ["deploy:request", "audit:read", "governance:request"], createdAt: created, now,
      calls: [{ scope: "deploy:request", lastAt: at(2) }, { scope: "governance:request", lastAt: at(40) }] });
    expect(u).toMatchObject({ judged: true, days: 90, unused: ["audit:read"], suggestion: ["deploy:request", "governance:request"] });
    expect(u.used.map((x) => x.scope)).toEqual(["deploy:request", "governance:request"]);
    expect(scopeUseLine(u)).toBe("Its calls in the last 90 days needed 2 permissions: deploy:request, governance:request. No recorded use of audit:read.");
  });

  it("turns wildcards into the concrete permissions the calls needed", () => {
    const star = keyScopeUse({ scopes: ["*"], createdAt: created, now, calls: [{ scope: "pipeline:read", lastAt: at(1) }, { scope: "deploy:request", lastAt: at(3) }] });
    expect(star).toMatchObject({ unused: [], suggestion: ["deploy:request", "pipeline:read"] });
    expect(star.used[0]).toEqual({ scope: "*", lastAt: at(1) });
    const res = keyScopeUse({ scopes: ["deploy:*"], createdAt: created, now, calls: [{ scope: "deploy:request", lastAt: at(1) }] });
    expect(res.suggestion).toEqual(["deploy:request"]);
  });

  it("says nothing when the key already holds exactly what it uses", () => {
    const u = keyScopeUse({ scopes: ["deploy:request"], createdAt: created, now, calls: [{ scope: "deploy:request", lastAt: at(1) }] });
    expect(u.suggestion).toBeNull();
    expect(scopeUseLine(u)).toBe("Used every permission it has in the last 90 days.");
  });

  it("never judges a young key, a key with no calls, or calls its permissions couldn't have made", () => {
    expect(keyScopeUse({ scopes: ["deploy:request", "audit:read"], createdAt: at(10), now, calls: [{ scope: "deploy:request", lastAt: at(1) }] })).toMatchObject({ judged: false, reason: "too_new" });
    expect(keyScopeUse({ scopes: ["deploy:request", "audit:read"], createdAt: created, now, calls: [] })).toMatchObject({ judged: false, reason: "no_calls" });
    expect(keyScopeUse({ scopes: ["audit:read"], createdAt: created, now, calls: [{ scope: "deploy:request", lastAt: at(1) }, { scope: "nonsense", lastAt: at(1) }] })).toMatchObject({ judged: false, reason: "no_calls" });
    expect(scopeUseLine(keyScopeUse({ scopes: ["audit:read"], createdAt: at(10), now, calls: [] }))).toBeNull();
  });

  it("uses the key's age as the window when it is younger than 90 days", () => {
    expect(keyScopeUse({ scopes: ["deploy:request", "audit:read"], createdAt: at(45), now, calls: [{ scope: "deploy:request", lastAt: at(1) }] }).days).toBe(45);
  });
});

describe("narrowerScopes", () => {
  it("accepts only concrete permissions the old key already allows, deduplicated and sorted", () => {
    expect(narrowerScopes(["deploy:*", "audit:read"], ["deploy:request", "audit:read", "deploy:request"])).toEqual({ ok: true, scopes: ["audit:read", "deploy:request"] });
    expect(narrowerScopes(["*"], ["usage:read"])).toEqual({ ok: true, scopes: ["usage:read"] });
  });
  it("refuses anything that would widen or isn't a list", () => {
    for (const r of [[], ["deploy:*"], ["*"], ["governance:request"], ["x"], "deploy:request", null, [1]]) expect(narrowerScopes(["deploy:*"], r).ok).toBe(false);
  });
});

describe("key lifelines: narrow need", () => {
  const key = (over: Partial<KlKey>): KlKey => ({ id: "k", name: "ci", prefix: "vxlk_live_a", scopes: ["deploy:request", "audit:read"], createdAt: created, expiresAt: new Date(now + 60 * DAY).toISOString(), revokedAt: null, lastUsedAt: at(1), ...over });
  it("lists a key holding permissions its calls never needed, after rotate and revoke", () => {
    const keys = [
      key({ id: "wide", name: "wide", narrow: { needed: ["deploy:request"], unused: ["audit:read"], days: 90 } }),
      key({ id: "idle", name: "idle", lastUsedAt: at(40) }),
      key({ id: "soon", name: "soon", expiresAt: new Date(now + 3 * DAY).toISOString() }),
    ];
    const needs = keyNeeds(keys, new Date(now));
    expect(needs.map((n) => n.kind)).toEqual(["rotate", "revoke", "narrow"]);
    expect(needs[2]).toMatchObject({ keyId: "wide", action: "Narrow it", title: "wide holds 1 permission its calls never needed" });
    expect(needs[2].detail).toContain("needed only deploy:request");
  });
  it("says when narrowing is the only thing that needs you, and skips rotated keys", () => {
    const scene = buildKeyLifelines({ keys: [key({ narrow: { needed: ["deploy:request"], unused: ["audit:read"], days: 90 } })], now: new Date(now), width: 800 });
    expect(scene.sub).toBe("1 key holds more than it uses.");
    expect(keyNeeds([key({ rotatedAt: at(1), narrow: { needed: ["deploy:request"], unused: ["audit:read"], days: 90 } })], new Date(now))).toEqual([]);
  });
});
