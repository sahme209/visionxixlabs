import { describe, expect, it } from "vitest";
import { apiKeyHealthScene } from "../apiKeyHealth";
import type { KlKey } from "../keyLifelines";

const now = new Date("2026-12-12T12:00:00Z");
const DAY = 86_400_000;
const at = (d: number) => new Date(now.getTime() + d * DAY).toISOString();
const key = (id: string, extra: Partial<KlKey> = {}): KlKey => ({ id, name: id, prefix: `vxlk_${id}`, scopes: ["governance:request"], createdAt: at(-10), expiresAt: at(60), revokedAt: null, lastUsedAt: at(-1), ...extra });

describe("apiKeyHealthScene", () => {
  it("is clear when every working key is used and none stops soon", () => {
    expect(apiKeyHealthScene([key("ci"), key("agent")], now)).toEqual({ tone: "ok", headline: "2 API keys work; none needs you", needs: [] });
  });

  it("says when no key works rather than calling it fine with keys", () => {
    expect(apiKeyHealthScene([key("gone", { expiresAt: at(-1) })], now).headline).toBe("No API keys work right now");
  });

  it("leads with the most urgent key and counts the rest", () => {
    const s = apiKeyHealthScene([key("idle", { lastUsedAt: at(-40) }), key("soon", { expiresAt: at(2) })], now);
    expect(s).toEqual({ tone: "bad", headline: "soon stops working in 2 days, and 1 more", needs: [{ tone: "bad" }, { tone: "wait" }] });
  });

  it("counts a rotated key still in use and leaves narrowing to the API keys page", () => {
    const s = apiKeyHealthScene([key("old", { rotatedAt: at(-2), expiresAt: at(3), lastUsedAt: at(-1) }), key("wide", { narrow: { needed: ["a"], unused: ["b"], days: 30 } })], now);
    expect(s.tone).toBe("wait");
    expect(s.needs).toHaveLength(1);
    expect(s.headline).toBe("old was rotated, but the old secret was used yesterday");
  });
});
