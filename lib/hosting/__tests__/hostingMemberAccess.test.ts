import { describe, expect, it } from "vitest";
import { ACCESS_REFUSAL_TEXT, accessDecision, accessRequestOf, memberAccessKey, memberAccessSecret, memberSignInOf, memberSignInVersionOf, openAccess, safeNext, signAccess } from "../hostingMemberAccess";

const q = (o: Record<string, string>) => new URLSearchParams(o);
const want = { t: "c" as const, a: "app1", s: "web-pr-4", h: "web-pr-4.1-2-3-4.sslip.io", v: 2 };

describe("sign in with V19 tokens", () => {
  const key = memberAccessKey("s".repeat(32), "app1", 2);
  it("derives a different key per app and per version", () => {
    expect(key).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(memberAccessKey("s".repeat(32), "app1", 3)).not.toBe(key);
    expect(memberAccessKey("s".repeat(32), "app2", 2)).not.toBe(key);
  });
  it("opens only a token for the same kind, app, slot, address and version, before it expires", () => {
    const t = signAccess(key, { ...want, e: 1000 });
    expect(openAccess(key, t, want, 999)).toBe(true);
    expect(openAccess(key, t, want, 1000)).toBe(false);
    expect(openAccess(key, t, { ...want, t: "h" }, 1)).toBe(false);
    expect(openAccess(key, t, { ...want, h: "other.sslip.io" }, 1)).toBe(false);
    expect(openAccess(key, t, { ...want, s: "web-pr-5" }, 1)).toBe(false);
    expect(openAccess(key, t, { ...want, v: 3 }, 1)).toBe(false);
    expect(openAccess(memberAccessKey("s".repeat(32), "app1", 3), t, want, 1)).toBe(false);
  });
  it("refuses tampered or malformed tokens", () => {
    const t = signAccess(key, { ...want, e: 1000 });
    const [body, sig] = t.split(".");
    const forged = Buffer.from(JSON.stringify({ ...want, e: 9_999_999_999 })).toString("base64url");
    expect(openAccess(key, `${forged}.${sig}`, want, 1)).toBe(false);
    expect(openAccess(key, `${body}.${sig}.x`, want, 1)).toBe(false);
    expect(openAccess(key, body, want, 1)).toBe(false);
    expect(openAccess(key, null, want, 1)).toBe(false);
    expect(openAccess(key, "x".repeat(2000), want, 1)).toBe(false);
  });
  it("matches the agent's own copy of the format", async () => {
    const { createHmac } = await import("node:crypto");
    const t = signAccess(key, { ...want, e: 1000 });
    const [body, sig] = t.split(".");
    expect(createHmac("sha256", key).update(body).digest("base64url")).toBe(sig);
  });
});

describe("the setting", () => {
  it("is on only with a whole saved setting", () => {
    expect(memberSignInOf({ memberSignIn: { on: true, version: 2, changedAt: "2026-12-09T06:00:00.000Z", changedBy: "u1" } })).toEqual({ on: true, version: 2, changedAt: "2026-12-09T06:00:00.000Z", changedBy: "u1" });
    expect(memberSignInOf({ memberSignIn: { on: false, version: 2, changedAt: "2026-12-09T06:00:00.000Z" } })).toBeNull();
    expect(memberSignInOf({ memberSignIn: { on: true, version: 0, changedAt: "2026-12-09T06:00:00.000Z" } })).toBeNull();
    expect(memberSignInOf({})).toBeNull();
  });
  it("remembers the last version even when off, so old cookies never come back", () => {
    expect(memberSignInVersionOf({ memberSignIn: { on: false, version: 4 } })).toBe(4);
    expect(memberSignInVersionOf({})).toBe(0);
    expect(memberSignInVersionOf({ memberSignIn: { version: "4" } })).toBe(0);
  });
  it("needs a signing secret of 16 characters or more", () => {
    expect(memberAccessSecret({ HOSTING_ACCESS_SECRET: "x".repeat(16) })).toBe("x".repeat(16));
    expect(memberAccessSecret({ NEXTAUTH_SECRET: "y".repeat(20) })).toBe("y".repeat(20));
    expect(memberAccessSecret({ NEXTAUTH_SECRET: "short" })).toBeNull();
    expect(memberAccessSecret({})).toBeNull();
  });
});

describe("the request V19 receives", () => {
  it("reads only well-formed values and keeps 'next' on the same address", () => {
    expect(accessRequestOf(q({ app: "app1", slot: "web-pr-4", host: "Web-PR-4.1-2-3-4.SSLIP.io", next: "/a?b=1" }))).toEqual({ appId: "app1", slot: "web-pr-4", host: "web-pr-4.1-2-3-4.sslip.io", next: "/a?b=1" });
    expect(accessRequestOf(q({ app: "app1", slot: "web", host: "10.0.0.1" }))).toBeNull();
    expect(accessRequestOf(q({ app: "app 1", slot: "web", host: "a.com" }))).toBeNull();
    expect(accessRequestOf(q({ app: "app1", slot: "Web", host: "a.com" }))).toBeNull();
  });
  it("never sends anyone to another site", () => {
    for (const bad of ["//evil.com", "https://evil.com", "/\\evil.com", "evil", "/a b", "/.v19/access?t=x", undefined]) expect(safeNext(bad), String(bad)).toBe("/");
    expect(safeNext("/dashboard?x=1#y")).toBe("/dashboard?x=1#y");
  });
});

describe("V19's decision", () => {
  const all = { appFound: true, sameWorkspace: true, memberSignInOn: true, hostBelongs: true, secretSet: true };
  it("lets in a member of the app's workspace on one of its addresses", () => {
    expect(accessDecision(all)).toEqual({ ok: true });
  });
  it("says the same thing about a missing app and someone else's app", () => {
    expect(accessDecision({ ...all, appFound: false })).toEqual({ ok: false, refusal: "app_not_found" });
    expect(accessDecision({ ...all, sameWorkspace: false, memberSignInOn: false, hostBelongs: false })).toEqual({ ok: false, refusal: "not_member" });
    expect(ACCESS_REFUSAL_TEXT.app_not_found).toBe(ACCESS_REFUSAL_TEXT.not_member);
  });
  it("refuses when off, for another address, or without a secret", () => {
    expect(accessDecision({ ...all, memberSignInOn: false })).toEqual({ ok: false, refusal: "member_sign_in_off" });
    expect(accessDecision({ ...all, hostBelongs: false })).toEqual({ ok: false, refusal: "address_not_for_app" });
    expect(accessDecision({ ...all, secretSet: false })).toEqual({ ok: false, refusal: "sign_in_unavailable" });
  });
});
