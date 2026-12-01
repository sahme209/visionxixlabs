import { describe, expect, it } from "vitest";
import { nextResetAllowedAt, validateReset } from "../budgetReset";

const now = new Date("2026-12-01T12:00:00Z");
const ago = (h: number) => new Date(now.getTime() - h * 3_600_000);

describe("validateReset", () => {
  it("accepts a service or * with a real reason, trimmed", () => {
    expect(validateReset({ service: "checkout-api", reason: "  Bad config rolled back in #812  " })).toEqual({ ok: true, value: { service: "checkout-api", reason: "Bad config rolled back in #812" } });
    expect(validateReset({ service: "*", reason: "Region outage at the provider, now over" }).ok).toBe(true);
  });
  it("refuses short or missing reasons, bad services, extra fields and credentials", () => {
    expect(validateReset({ service: "api", reason: "fixed" }).ok).toBe(false);
    expect(validateReset({ service: "api" }).ok).toBe(false);
    expect(validateReset({ service: "-api", reason: "A long enough reason" }).ok).toBe(false);
    expect(validateReset({ service: "api", reason: "A long enough reason", extra: 1 }).ok).toBe(false);
    expect(validateReset(null).ok).toBe(false);
    const leaked = validateReset({ service: "api", reason: "fixed, token ghp_0123456789abcdefghijklmnopqrstuvwxyzAB" });
    expect(leaked.ok).toBe(false);
  });
});

describe("nextResetAllowedAt", () => {
  it("allows one reset a day per service; * blocks and is blocked by every service", () => {
    expect(nextResetAllowedAt("api", [], now)).toBeNull();
    expect(nextResetAllowedAt("api", [{ service: "api", resetAt: ago(3) }], now)).toEqual(new Date(ago(3).getTime() + 24 * 3_600_000));
    expect(nextResetAllowedAt("web", [{ service: "api", resetAt: ago(3) }], now)).toBeNull();
    expect(nextResetAllowedAt("web", [{ service: "*", resetAt: ago(3) }], now)).not.toBeNull();
    expect(nextResetAllowedAt("*", [{ service: "web", resetAt: ago(3) }], now)).not.toBeNull();
    expect(nextResetAllowedAt("api", [{ service: "api", resetAt: ago(25) }], now)).toBeNull();
  });
});
