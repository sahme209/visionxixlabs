import { describe, expect, it } from "vitest";
import { bytesText, compactNumber, dayStart, daySource, mergeSources, summarizeUsage, type SlotDay } from "@/lib/hosting/hostingUsage";

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 11, 8, 6, 0, 0);
const TODAY = dayStart(NOW);
const WEEK = 7 * DAY;
const row = (slot: string, daysAgo: number, requests: number, extra: Partial<SlotDay> = {}): SlotDay => ({ slot, day: TODAY - daysAgo * DAY, requests, bytesOut: requests * 1000, status4xx: 0, status5xx: 0, ...extra });
const groups = [{ key: "prod", name: "Production", slots: ["web-prod"] }, { key: "previews", name: "Previews", slots: ["web-pr-1"] }];

describe("daySource and mergeSources", () => {
  it("uses samples only for days the per-minute samples still fully cover", () => {
    expect(daySource(TODAY, NOW, WEEK)).toBe("samples");
    expect(daySource(TODAY - 6 * DAY, NOW, WEEK)).toBe("samples");
    expect(daySource(TODAY - 7 * DAY, NOW, WEEK)).toBe("daily");
  });
  it("never counts a day twice", () => {
    const merged = mergeSources([row("a", 1, 10), row("a", 7, 99)], [row("a", 1, 50), row("a", 7, 20)], NOW, WEEK);
    expect(merged.map((r) => r.requests).sort((x, y) => x - y)).toEqual([10, 20]);
  });
});

describe("summarizeUsage", () => {
  it("zero-fills every day, sums totals and groups, and counts deploys in the window", () => {
    const s = summarizeUsage({
      range: "7d", now: NOW,
      rows: [row("web-prod", 0, 100, { status5xx: 5 }), row("web-prod", 2, 300), row("web-pr-1", 1, 50), row("web-prod", 9, 999)],
      previousRows: null,
      rollouts: [
        { slot: "web-prod", kind: "release", status: "healthy", createdAt: new Date(NOW - DAY), buildSeconds: 90 },
        { slot: "web-prod", kind: "release", status: "failed", createdAt: new Date(NOW - 2 * DAY), buildSeconds: null },
        { slot: "web-pr-1", kind: "preview", status: "healthy", createdAt: new Date(NOW - 20 * DAY), buildSeconds: 30 },
      ],
      groups, firstCountedDay: TODAY - 30 * DAY,
    });
    expect(s.days).toHaveLength(7);
    expect(s.days[6]!.day).toBe("2026-12-08");
    expect(s.totals.requests).toBe(450);
    expect(s.totals.errorRate).toBeCloseTo(5 / 450);
    expect(s.totals).toMatchObject({ deploys: 2, failedDeploys: 1, buildSeconds: 90, builds: 1 });
    expect(s.groups.find((g) => g.key === "prod")).toMatchObject({ requests: 400, deploys: 2, buildSeconds: 90 });
    expect(s.groups.find((g) => g.key === "previews")).toMatchObject({ requests: 50, deploys: 0 });
    expect(s.countedSince).toBeNull();
    expect(s.sentence).toBe("450 requests and 439.5 KB sent; busiest day Dec 6 (300).");
  });

  it("says when counting began instead of showing zeros as measured", () => {
    const s = summarizeUsage({ range: "30d", now: NOW, rows: [row("web-prod", 0, 1)], previousRows: null, rollouts: [], groups, firstCountedDay: TODAY - 3 * DAY });
    expect(s.countedSince).toBe("2026-12-05");
    expect(s.sentence).toBe("1 request and 1000 B sent.");
  });

  it("compares with the period before only when it was counted, and only for a real change", () => {
    const base = { range: "7d" as const, now: NOW, rows: [row("web-prod", 0, 2000)], rollouts: [], groups, firstCountedDay: TODAY - 60 * DAY };
    expect(summarizeUsage({ ...base, previousRows: [row("web-prod", 8, 1000)] }).sentence).toContain("up 100% on the 7 days before");
    expect(summarizeUsage({ ...base, previousRows: [row("web-prod", 8, 1980)] }).sentence).not.toContain("on the 7 days before");
    expect(summarizeUsage({ ...base, previousRows: null }).previous).toBeNull();
  });

  it("is honest when nothing was ever counted or nothing happened", () => {
    expect(summarizeUsage({ range: "7d", now: NOW, rows: [], previousRows: null, rollouts: [], groups, firstCountedDay: null }).sentence).toMatch(/^Nothing has been counted/);
    const quiet = summarizeUsage({ range: "7d", now: NOW, rows: [], previousRows: null, rollouts: [], groups, firstCountedDay: TODAY - 40 * DAY });
    expect(quiet.sentence).toBe("No requests and no deploys in the last 7 days.");
    expect(quiet.totals.errorRate).toBeNull();
  });

  it("hides quiet groups only when there are many", () => {
    const many = Array.from({ length: 6 }, (_, i) => ({ key: `e${i}`, name: `E${i}`, slots: [`s${i}`] }));
    const s = summarizeUsage({ range: "7d", now: NOW, rows: [row("s1", 0, 5)], previousRows: null, rollouts: [], groups: many, firstCountedDay: TODAY - 40 * DAY });
    expect(s.groups.map((g) => g.key)).toEqual(["e1"]);
  });
});

describe("number words", () => {
  it("formats counts and bytes", () => {
    expect(compactNumber(999)).toBe("999");
    expect(compactNumber(1500)).toBe("1.5k");
    expect(compactNumber(25_000)).toBe("25k");
    expect(compactNumber(3_200_000)).toBe("3.2M");
    expect(bytesText(2048)).toBe("2.0 KB");
    expect(bytesText(3 * 1073741824)).toBe("3.00 GB");
  });
});
