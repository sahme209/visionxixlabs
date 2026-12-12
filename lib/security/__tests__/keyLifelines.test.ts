import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { buildKeyLifelines, keyNeeds, klCloseUp, type KlKey } from "../keyLifelines";
import { renderKeyLifelines, type KlH } from "../keyLifelinesRender";

const now = new Date("2026-12-07T12:00:00Z");
const DAY = 86_400_000;
const at = (days: number) => new Date(now.getTime() + days * DAY).toISOString();
const key = (id: string, made: number, ends: number | null, extra: Partial<KlKey> = {}): KlKey => ({ id, name: id, prefix: `vxl_${id}`, scopes: ["governance:request"], createdAt: at(made), expiresAt: ends === null ? null : at(ends), revokedAt: null, lastUsedAt: at(-1), ...extra });

describe("key lifelines", () => {
  it("flags a rotated key whose old secret is still being used, urgent in its last day", () => {
    const used = key("old", -60, 3, { rotatedAt: at(-2), lastUsedAt: at(-0.5) });
    const last = key("last", -60, 0.5, { rotatedAt: at(-6), lastUsedAt: at(-1) });
    const quiet = key("quiet", -60, 3, { rotatedAt: at(-2), lastUsedAt: at(-3) });
    const needs = keyNeeds([used, quiet, last], now, "UTC");
    expect(needs.map((n) => [n.kind, n.keyId, n.tone])).toEqual([["swap", "last", "bad"], ["swap", "old", "wait"]]);
    expect(needs[1].title).toBe("old was rotated, but the old secret was used today");
    expect(needs[1].detail).toContain("Put the new secret wherever this key is used, then revoke the old one.");
    expect(buildKeyLifelines({ keys: [used], now, width: 900, timeZone: "UTC" }).sub).toBe("old was rotated, but the old secret was used today. That's the only thing that needs you.");
  });

  it("is calm when every key is used and none stops within two weeks", () => {
    const scene = buildKeyLifelines({ keys: [key("ci", -10, 50)], now, width: 900 });
    expect(scene.needs).toEqual([]);
    expect(scene.headline).toBe("1 API key works right now");
    expect(scene.sub).toBe("Every key is in use and none stops within two weeks. Nothing needs you.");
  });

  it("puts keys that stop soonest first and ranks rotate before revoke", () => {
    const keys = [key("later", -30, 20), key("idle", -60, 30, { lastUsedAt: at(-45) }), key("soon", -88, 2), key("week", -80, 10), key("never", -40, 50, { lastUsedAt: null })];
    const needs = keyNeeds(keys, now, "UTC");
    expect(needs.map((n) => [n.kind, n.keyId, n.tone])).toEqual([["rotate", "soon", "bad"], ["rotate", "week", "wait"], ["revoke", "idle", "wait"], ["revoke", "never", "wait"]]);
    expect(needs[0].title).toBe("soon stops working in 2 days");
    expect(needs[2].title).toBe("Nobody has used idle in 45 days");
    expect(needs[3].title).toBe("never has never been used");
    const scene = buildKeyLifelines({ keys, now, width: 900, timeZone: "UTC" });
    expect(scene.rows.map((r) => r.id)).toEqual(["soon", "week", "later", "idle", "never"]);
    expect(scene.sub).toBe("soon stops working in 2 days. 4 things need you, most urgent first.");
  });

  it("never asks to rotate a key that was already rotated, and draws its overlap", () => {
    const keys = [key("old", -80, 1, { rotatedAt: at(0) })];
    expect(keyNeeds(keys, now)).toEqual([]);
    const row = buildKeyLifelines({ keys, now, width: 900 }).rows[0];
    expect(row.state).toBe("handed_over");
    expect(row.note).toBe("Old key, 1 day left");
  });

  it("keeps keys that ended in the last two weeks and drops older ones", () => {
    const keys = [key("live", -5, 60), key("gone", -40, -3, { revokedAt: at(-5) }), key("ancient", -200, -100)];
    const scene = buildKeyLifelines({ keys, now, width: 900 });
    expect(scene.rows.map((r) => [r.id, r.state])).toEqual([["live", "live"], ["gone", "revoked"]]);
    expect(scene.rows[1].xCut).not.toBeNull();
  });

  it("close-up tells the key's story to the second", () => {
    const cu = klCloseUp([key("ci", -10, 50, { createdBy: "Dana", allowedCidrs: ["203.0.113.0/24"] })], "ci", now, "UTC");
    expect(cu?.steps.map((s) => [s.label, s.state])).toEqual([["Key made", "done"], ["Last used", "now"], ["Stops working", "next"]]);
    expect(cu?.facts.find((f) => f.label === "From")?.value).toBe("203.0.113.0/24");
    expect(cu?.facts[0]).toEqual({ label: "Left", value: "50 d" });
    expect(klCloseUp([], "x", now)).toBeNull();
  });

  it("renders the needs first with one filled button and the rail below", () => {
    const scene = buildKeyLifelines({ keys: [key("soon", -88, 2), key("never", -40, 50, { lastUsedAt: null })], now, width: 900 });
    const html = renderToStaticMarkup(renderKeyLifelines(createElement as unknown as KlH, scene, { onSelect: () => undefined, onNeed: () => undefined }));
    expect(html.indexOf("kl-needs")).toBeLessThan(html.indexOf("kl-svg"));
    expect(html.match(/class="kl-act"/g)).toHaveLength(1);
    expect(html).toContain("Rotate it");
    expect(html).toContain("Revoke it");
  });
});
