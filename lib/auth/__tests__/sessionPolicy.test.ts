import { expect, it } from "vitest";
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
