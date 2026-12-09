import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { HealthHistoryView } from "../HealthHistory";
import { healthHistory } from "@/lib/founder/healthHistory";

const now = new Date("2026-12-09T12:00:00Z");
const html = (data: Parameters<typeof HealthHistoryView>[0]["data"]) => renderToStaticMarkup(createElement(HealthHistoryView, { data }));

describe("HealthHistoryView", () => {
  it("says not read when the snapshots could not be read", () => {
    const out = html(null);
    expect(out).toContain("Not read");
    expect(out).toContain("nothing here means zero");
  });
  it("explains an empty history without a chart", () => {
    const out = html(healthHistory([], now));
    expect(out).toContain("No health snapshot in the last 30 days");
    expect(out).not.toContain("one bar per day");
  });
  it("draws one bar per day, marks gaps and links each change", () => {
    const out = html(healthHistory([
      { at: new Date("2026-12-02T12:00:00Z"), bands: { org_aaaaaa: "healthy", org_bbbbbb: "at_risk" } },
      { at: new Date("2026-12-09T08:00:00Z"), bands: { org_aaaaaa: "at_risk", org_bbbbbb: "watch" } },
    ], now));
    expect(out.match(/<li[^>]*aria-label="[A-Z][a-z]{2} \d{1,2}: /g)).toHaveLength(30);
    expect(out).toContain("no snapshot");
    expect(out).toContain("Dec 9: 1 at risk, 1 watch, 0 new, 0 healthy");
    expect(out).toContain('href="/founder/workspaces/org_aaaaaa"');
    expect(out).toContain('href="/founder/workspaces/org_bbbbbb"');
    expect(out).toContain('href="/founder/workspaces?filter=at_risk"');
    expect(out).toContain("Nobody has stayed at risk 14 days.");
    expect(out).toContain("never contacted");
    expect(out).not.toMatch(/amber|orange|yellow/);
  });
});
