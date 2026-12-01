import { describe, expect, it } from "vitest";
import { classifyChannel, countChannels, decodeFirstTouch, encodeFirstTouch, readFirstTouch } from "../firstTouch";

const NOW = new Date("2026-12-01T12:00:00Z");
const SITE = "https://visionxixlabs.com";

describe("readFirstTouch", () => {
  it("prefers a ref code and labels it a referral", () => {
    const t = readFirstTouch(`${SITE}/download?ref=ACME-team&utm_source=x`, "https://news.ycombinator.com/item?id=1", NOW);
    expect(t).toEqual({ source: "acme-team", medium: "referral", campaign: null, landing: "/download", channel: "referral", at: "2026-12-01" });
  });

  it("uses campaign tags before the referrer", () => {
    const t = readFirstTouch(`${SITE}/?utm_source=producthunt&utm_medium=launch&utm_campaign=dec-2026`, "", NOW);
    expect(t).toMatchObject({ source: "producthunt", medium: "launch", campaign: "dec-2026", channel: "product_hunt" });
  });

  it("keeps only the referring host, never its path or query", () => {
    const t = readFirstTouch(`${SITE}/compare/harness`, "https://www.google.com/search?q=harness+alternative", NOW);
    expect(t).toMatchObject({ source: "google.com", medium: null, landing: "/compare/harness", channel: "search" });
    expect(JSON.stringify(t)).not.toContain("harness+alternative");
  });

  it("treats same-site and missing referrers as direct", () => {
    expect(readFirstTouch(`${SITE}/pricing`, `${SITE}/`, NOW)?.channel).toBe("direct");
    expect(readFirstTouch(`${SITE}/compare/octopus`, "", NOW)?.channel).toBe("comparison_page");
  });

  it("drops tags with unexpected characters", () => {
    const t = readFirstTouch(`${SITE}/?utm_source=<script>&utm_campaign=a%20b`, "", NOW);
    expect(t).toMatchObject({ source: "direct", campaign: null });
  });

  it("returns null for an unparseable URL", () => {
    expect(readFirstTouch("not a url", "", NOW)).toBeNull();
  });
});

describe("classifyChannel", () => {
  it.each([
    ["news.ycombinator.com", null, "hacker_news"],
    ["old.reddit.com", null, "reddit"],
    ["github.com", null, "github"],
    ["chatgpt.com", null, "ai_assistant"],
    ["bing.com", null, "search"],
    ["linkedin.com", null, "social"],
    ["newsletter", "email", "campaign"],
    ["dev.to", null, "other_site"],
  ] as const)("%s → %s", (source, medium, channel) => {
    expect(classifyChannel(source, medium, "/", false)).toBe(channel);
  });
});

describe("cookie encoding", () => {
  it("round-trips", () => {
    const t = readFirstTouch(`${SITE}/switch?utm_source=hn`, "", NOW)!;
    expect(decodeFirstTouch(encodeFirstTouch(t))).toEqual(t);
  });

  it("rejects tampered or oversized values", () => {
    expect(decodeFirstTouch(encodeURIComponent(JSON.stringify(["a b", null, null, "/", "direct", "2026-12-01"])))).toBeNull();
    expect(decodeFirstTouch(encodeURIComponent(JSON.stringify(["a", null, null, "/", "paid_ads", "2026-12-01"])))).toBeNull();
    expect(decodeFirstTouch(encodeURIComponent(JSON.stringify(["a", null, null, "/x?y=1", "direct", "2026-12-01"])))).toBeNull();
    expect(decodeFirstTouch("x".repeat(700))).toBeNull();
    expect(decodeFirstTouch("%E0%A4%A")).toBeNull();
    expect(decodeFirstTouch(null)).toBeNull();
  });
});

describe("countChannels", () => {
  it("counts known channels most first and skips unknown rows", () => {
    expect(countChannels([{ channel: "search" }, { channel: "hacker_news" }, { channel: "search" }, { channel: "bogus" }, { channel: 3 }])).toEqual([
      { channel: "search", label: "Search", count: 2 },
      { channel: "hacker_news", label: "Hacker News", count: 1 },
    ]);
  });
});
