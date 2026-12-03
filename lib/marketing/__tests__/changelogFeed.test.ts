import { describe, expect, it } from "vitest";
import { changelogAtom, changelogDates, cleanChangelogText, desktopReleaseItems, parseChangelogLines, prChangelogItems, type MergedPr } from "../changelogFeed";

const pr = (over: Partial<MergedPr>): MergedPr => ({ number: 1, title: "t", body: null, mergedAt: "2026-12-03T10:00:00Z", baseRef: "main", authorType: "User", ...over });

describe("changelog lines", () => {
  it("publishes only opted-in lines, with an optional known area", () => {
    const body = "Some internal notes about lib/x.ts\nChangelog: deploy is now the main button\n- Changelog (Desktop): Viewers see why a control is off.\nChangelog (Mystery): refused\nChangelog: none";
    expect(parseChangelogLines(body)).toEqual([
      { area: null, text: "Deploy is now the main button." },
      { area: "Desktop", text: "Viewers see why a control is off." },
    ]);
  });
  it("refuses code, paths and links, strips markdown, and ignores fenced examples", () => {
    expect(cleanChangelogText("Fixed `freezeEnd` rule")).toBeNull();
    expect(cleanChangelogText("Updated lib/status/statusHistory.ts")).toBeNull();
    expect(cleanChangelogText("See https://example.com")).toBeNull();
    expect(cleanChangelogText("**Faster** [run map](/docs/x) loading")).toBe("Faster run map loading.");
    expect(parseChangelogLines("```\nChangelog: example only\n```")).toEqual([]);
    expect(parseChangelogLines(Array.from({ length: 9 }, (_, i) => `Changelog: Item ${i}`).join("\n"))).toHaveLength(5);
  });
  it("skips bots, unmerged and non-main PRs and sorts newest first", () => {
    const items = prChangelogItems([
      pr({ number: 2, body: "Changelog: A", mergedAt: "2026-12-01T00:00:00Z" }),
      pr({ number: 3, body: "Changelog: B" }),
      pr({ number: 4, body: "Changelog: bot", authorType: "Bot" }),
      pr({ number: 5, body: "Changelog: open", mergedAt: null }),
      pr({ number: 6, body: "Changelog: other", baseRef: "release" }),
    ]);
    expect(items.map((i) => [i.pr, i.date])).toEqual([[3, "2026-12-03"], [2, "2026-12-01"]]);
  });
});

describe("desktop releases and feed", () => {
  it("keeps plain desktop tags with GitHub links, newest first, once each", () => {
    const items = desktopReleaseItems([
      { tag: "desktop-v0.1.32", publishedAt: "2026-12-02T09:00:00Z", htmlUrl: "https://github.com/o/r/releases/tag/desktop-v0.1.32" },
      { tag: "desktop-v0.1.33", publishedAt: "2026-12-03T09:00:00Z", htmlUrl: "https://github.com/o/r/releases/tag/desktop-v0.1.33" },
      { tag: "desktop-v0.1.33-rc1", publishedAt: "2026-12-03T08:00:00Z", htmlUrl: "https://github.com/o/r" },
      { tag: "desktop-v0.1.31", publishedAt: "2026-12-01T09:00:00Z", htmlUrl: "javascript:alert(1)" },
    ]);
    expect(items.map((i) => i.version)).toEqual(["0.1.33", "0.1.32"]);
    expect(changelogDates(items, [{ date: "2026-12-03" }, { date: "2026-11-01" }])).toEqual(["2026-12-03", "2026-12-02", "2026-11-01"]);
  });
  it("escapes feed text", () => {
    const xml = changelogAtom("https://v19.test", [{ id: "a", date: "2026-12-03", title: "<b>&", summary: "x", link: "https://v19.test/changelog" }], new Date(0));
    expect(xml).toContain("&lt;b&gt;&amp;");
    expect(xml).toContain("<updated>2026-12-03T12:00:00Z</updated>");
  });
});
