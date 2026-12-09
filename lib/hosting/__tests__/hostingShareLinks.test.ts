import { readFileSync } from "node:fs";
import crypto from "node:crypto";
import { describe, expect, it } from "vitest";
import { memberAccessKey, openAccess, signAccess } from "@/lib/hosting/hostingMemberAccess";
import { SHARE_HOURS, SHARE_MAX_SECONDS, shareCookieSeconds, shareDecision, shareHoursLabel, shareHoursOf, shareableSlot } from "@/lib/hosting/hostingShareLinks";

const agent = readFileSync("deploy/hosting/agent.mjs", "utf8");
/** The agent's own copies of the token functions (it has no imports), run as they are. */
function agentFns(): { openAccess: typeof openAccess; accessExpiry: (t: unknown) => number } {
  const grab = (name: string) => { const m = agent.match(new RegExp(`function ${name}\\([\\s\\S]*?\\n}\\n`)); if (!m) throw new Error(name); return m[0]; };
  return new Function("crypto", `${grab("openAccess")}\n${grab("accessExpiry")}\nreturn { openAccess, accessExpiry };`)(crypto);
}

describe("share link rules", () => {
  it("offers 1 hour, 1 day and 7 days only", () => {
    expect(SHARE_HOURS).toEqual([1, 24, 168]);
    expect(shareHoursOf(24)).toBe(24);
    for (const bad of [0, 2, 169, "24", null]) expect(shareHoursOf(bad)).toBeNull();
    expect(shareHoursLabel(168)).toBe("7 days");
    expect(SHARE_MAX_SECONDS).toBe(168 * 3600);
  });
  it("shares only addresses sign in with V19 protects", () => {
    for (const kind of ["preview", "upload", "snapshot"]) expect(shareableSlot({ kind, protect: "previews", tier: null })).toBe(true);
    expect(shareableSlot({ kind: "release", protect: "previews", tier: "staging" })).toBe(false);
    expect(shareableSlot({ kind: "release", protect: "non_production", tier: "staging" })).toBe(true);
    expect(shareableSlot({ kind: "release", protect: "non_production", tier: "production" })).toBe(false);
  });
  it("refuses in a fixed order", () => {
    const ok = { hours: 24 as const, slotFound: true, protectedSlot: true, memberSignInOn: true, secretSet: true, host: "a.example.com" };
    expect(shareDecision(ok)).toEqual({ ok: true });
    expect(shareDecision({ ...ok, hours: null })).toEqual({ ok: false, error: "share_hours_invalid" });
    expect(shareDecision({ ...ok, host: null })).toEqual({ ok: false, error: "share_address_not_found" });
    expect(shareDecision({ ...ok, protectedSlot: false })).toEqual({ ok: false, error: "share_not_protected" });
    expect(shareDecision({ ...ok, memberSignInOn: false })).toEqual({ ok: false, error: "member_sign_in_off" });
    expect(shareDecision({ ...ok, secretSet: false })).toEqual({ ok: false, error: "member_sign_in_unavailable" });
  });
  it("never lets the cookie outlive the link", () => {
    expect(shareCookieSeconds(1000 + 3600, 1000)).toBe(3600);
    expect(shareCookieSeconds(1000 + 7 * 86400, 1000)).toBe(12 * 3600);
    expect(shareCookieSeconds(900, 1000)).toBe(0);
  });
});

describe("the agent checks share links like V19 signs them", () => {
  const key = memberAccessKey("x".repeat(32), "app1", 3);
  const now = 1_800_000_000;
  const want = { a: "app1", s: "web-pr-4", h: "web-pr-4.1-2-3-4.sslip.io", v: 3 };
  const link = signAccess(key, { t: "s", ...want, e: now + 3600 });
  const fns = agentFns();
  it("opens a share link only as a share link, for its own address and version", () => {
    expect(fns.openAccess(key, link, { t: "s", ...want }, now)).toBe(true);
    expect(fns.openAccess(key, link, { t: "h", ...want }, now)).toBe(false);
    expect(fns.openAccess(key, link, { t: "s", ...want, h: "other.example.com" }, now)).toBe(false);
    expect(fns.openAccess(key, link, { t: "s", ...want, v: 4 }, now)).toBe(false);
    expect(fns.openAccess(key, link, { t: "s", ...want }, now + 3601)).toBe(false);
    expect(fns.openAccess(memberAccessKey("x".repeat(32), "app1", 4), link, { t: "s", ...want }, now)).toBe(false);
    expect(openAccess(key, link, { t: "s", ...want }, now)).toBe(true);
  });
  it("reads the link's end, so the cookie can stop with it", () => {
    expect(fns.accessExpiry(link)).toBe(now + 3600);
    expect(fns.accessExpiry("junk")).toBe(0);
  });
  it("keeps the same longest lifetime as V19", () => {
    expect(agent).toContain(`const SHARE_MAX_SECONDS = 7 * 86400;`);
    expect(agent).toMatch(/shareEnds - now > SHARE_MAX_SECONDS \+ 60/);
    expect(agent).toMatch(/seconds = Math\.min\(ACCESS_COOKIE_SECONDS, shareEnds - now\)/);
  });
});
