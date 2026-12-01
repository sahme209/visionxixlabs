import { describe, expect, it } from "vitest";
import { isSessionPolicyHours, sessionExpiredByPolicy } from "../sessionPolicy";

const now = Date.UTC(2026, 10, 30, 12);
const hoursAgo = (h: number) => Math.floor((now - h * 3_600_000) / 1000);

it("expires sessions older than the workspace limit, and ones with no recorded sign-in time", () => {
  expect(sessionExpiredByPolicy(hoursAgo(9), 8, now)).toBe(true);
  expect(sessionExpiredByPolicy(hoursAgo(7), 8, now)).toBe(false);
  expect(sessionExpiredByPolicy(undefined, 8, now)).toBe(true);
  expect(sessionExpiredByPolicy(undefined, null, now)).toBe(false);
});

it("accepts only the offered lengths", () => {
  for (const h of [8, 12, 24, 72, 168]) expect(isSessionPolicyHours(h)).toBe(true);
  for (const h of [1, 0, 30, "8", null]) expect(isSessionPolicyHours(h)).toBe(false);
});

describe("idle limit (customer round 18 follow-up)", () => {
  const now = 1_800_000_000_000;
  const at = (minutesAgo: number) => Math.floor((now - minutesAgo * 60_000) / 1000);
  it("measures from the last reported activity, or from sign-in before any is reported", async () => {
    const { sessionIdleByPolicy, isIdlePolicyMinutes } = await import("../sessionPolicy");
    expect(sessionIdleByPolicy(at(10), at(300), 15, now)).toBe(false);
    expect(sessionIdleByPolicy(at(20), at(300), 15, now)).toBe(true);
    expect(sessionIdleByPolicy(undefined, at(10), 15, now)).toBe(false);
    expect(sessionIdleByPolicy(undefined, undefined, 15, now)).toBe(true);
    expect(sessionIdleByPolicy(at(9999), at(9999), null, now)).toBe(false);
    expect([15, 30, 60, 120].every(isIdlePolicyMinutes)).toBe(true);
    expect(isIdlePolicyMinutes(5)).toBe(false);
  });
  it("ends a session past either limit", async () => {
    const { sessionEndedByPolicy } = await import("../sessionPolicy");
    expect(sessionEndedByPolicy({ authAt: at(60 * 9), seenAt: at(1) }, { maxSessionHours: 8, idleMinutes: null }, now)).toBe(true);
    expect(sessionEndedByPolicy({ authAt: at(60), seenAt: at(40) }, { maxSessionHours: null, idleMinutes: 30 }, now)).toBe(true);
    expect(sessionEndedByPolicy({ authAt: at(60), seenAt: at(5) }, { maxSessionHours: 8, idleMinutes: 30 }, now)).toBe(false);
    expect(sessionEndedByPolicy({ authAt: at(60) }, null, now)).toBe(false);
  });
});

describe("require two-step sign-in", () => {
  it("refuses a password-only sign-in, allows one with the second step or from another provider", async () => {
    const { sessionEndedByPolicy } = await import("../sessionPolicy");
    const now = Date.now(), at = Math.floor(now / 1000);
    expect(sessionEndedByPolicy({ authAt: at, passwordOnly: true }, { requireMfa: true }, now)).toBe(true);
    expect(sessionEndedByPolicy({ authAt: at, passwordOnly: false }, { requireMfa: true }, now)).toBe(false);
    expect(sessionEndedByPolicy({ authAt: at, passwordOnly: true }, { requireMfa: false }, now)).toBe(false);
  });
});
