import { describe, expect, it } from "vitest";
import { CHANNEL_IDS, xSpendAllows, type ChannelId } from "../channels";
import { checkPost, inventedNumbers } from "../honesty";
import { channelFits, composeTemplate, parseAiAnswer } from "../compose";
import { nextSlot, slotsBetween, zonedParts, zonedToUtc } from "../schedule";
import { ARTICLE_TOPICS, CARD_TOPICS, FILM_TOPICS, featureTopics, topicFacts } from "../topics";
import { aiJobs, applyAiRewrite, applyFounderAction, planRun, previewNext, readMarketingState, recordSend, xPostsInMonth, type RunContext } from "../queue";
import { CHANGELOG } from "@/lib/marketing/changelog";

const rule = { days: [2, 4, 6], hour: 13, minute: 23 };
const all = new Set<ChannelId>(CHANNEL_IDS);
let n = 0;
const ctx = (now: string, over: Partial<RunContext> = {}): RunContext => ({ now: new Date(now), connected: all, features: featureTopics(CHANGELOG), xPostsThisMonth: 0, newId: () => `id${++n}`, ...over });

describe("schedule", () => {
  it("keeps 1:23 PM New York across daylight saving", () => {
    expect(zonedToUtc(2026, 12, 8, 13, 23).toISOString()).toBe("2026-12-08T18:23:00.000Z");
    expect(zonedToUtc(2026, 7, 7, 13, 23).toISOString()).toBe("2026-07-07T17:23:00.000Z");
  });
  it("lists Tue/Thu/Sat slots in order", () => {
    const s = slotsBetween(rule, new Date("2026-12-06T10:00:00Z"), new Date("2026-12-13T10:00:00Z")).map((d) => d.toISOString());
    expect(s).toEqual(["2026-12-08T18:23:00.000Z", "2026-12-10T18:23:00.000Z", "2026-12-12T18:23:00.000Z"]);
    expect(zonedParts(new Date(s[2])).dow).toBe(6);
    expect(nextSlot(rule, new Date("2026-12-08T18:23:00Z"))?.toISOString()).toBe("2026-12-08T18:23:00.000Z");
  });
});

describe("honesty checks", () => {
  const base = { channel: "linkedin" as const, tags: [] };
  it("refuses compliance claims, uptime promises, banned companies and upvote asks", () => {
    expect(checkPost({ ...base, text: "V19 is SOC 2 ready" }, "")).toContainEqual(expect.stringMatching(/SOC 2/));
    expect(checkPost({ ...base, text: "99.99% uptime guaranteed" }, "").length).toBeGreaterThan(0);
    expect(checkPost({ ...base, text: "Built for teams like Optum" }, "")).toContainEqual(expect.stringMatching(/Optum/));
    expect(checkPost({ ...base, text: "Please upvote us today" }, "")).toContainEqual(expect.stringMatching(/upvotes/));
    expect(checkPost({ ...base, text: "Trusted by leading banks" }, "")).toContainEqual(expect.stringMatching(/customers/));
  });
  it("refuses numbers that are not in the facts", () => {
    expect(inventedNumbers("Cut incidents by 40%", "approvals")).toEqual(["40%"]);
    expect(inventedNumbers("Up to 25 per workspace in V19 0.1.36", "up to 25 per workspace")).toEqual([]);
  });
  it("needs a sample-data note with an image, no links on X, and an image on Instagram", () => {
    expect(checkPost({ ...base, text: "Look", imageUrl: "https://x/y.jpg" }, "")).toContainEqual(expect.stringMatching(/sample data/));
    expect(checkPost({ channel: "x", tags: [], text: "see visionxixlabs.com" }, "")).toContainEqual(expect.stringMatching(/no links/));
    expect(checkPost({ channel: "instagram", tags: [], text: "hi" }, "")).toContainEqual(expect.stringMatching(/needs an image/));
  });
});

describe("templates", () => {
  const topics = [...CARD_TOPICS, ...FILM_TOPICS, ...ARTICLE_TOPICS, ...featureTopics(CHANGELOG)];
  it("every template passes its own checks on every channel it fits", () => {
    for (const t of topics) for (const c of CHANNEL_IDS) {
      if (!channelFits(c, t)) continue;
      const p = composeTemplate(c, t);
      expect({ id: t.id, c, issues: checkPost(p, topicFacts(t)) }).toEqual({ id: t.id, c, issues: [] });
    }
  });
  it("X posts carry no link and fit the limit", () => {
    for (const t of topics) if (channelFits("x", t)) { const p = composeTemplate("x", t); expect(p.text.length).toBeLessThanOrEqual(270); expect(p.text).not.toMatch(/https?:/); }
  });
  it("reads a V19 AI article answer with its title", () => {
    const tpl = composeTemplate("devto", ARTICLE_TOPICS[0]);
    expect(parseAiAnswer("devto", tpl, "<think>x</think>TITLE: New title\n\nBody")).toMatchObject({ title: "New title", text: "Body" });
  });
});

describe("queue", () => {
  it("drafts the next slots ahead of time, then sends clean drafts when due", () => {
    const s0 = readMarketingState(null);
    const p1 = planRun(s0, ctx("2026-12-07T08:00:00Z"));
    expect(p1.drafted.map((d) => d.channel).sort()).toEqual(["instagram", "linkedin", "x"]);
    expect(p1.drafted.every((d) => d.slot === "2026-12-08T18:23:00.000Z" && d.issues.length === 0)).toBe(true);
    expect(p1.drafted[0].topicId).toBe("card-02");
    expect(p1.toSend).toEqual([]);
    const p2 = planRun(p1.next, ctx("2026-12-08T19:00:00Z"));
    expect(p2.toSend).toHaveLength(3);
    expect(p2.next.items.filter((i) => i.status === "publishing")).toHaveLength(3);
    const p3 = planRun(p2.next, ctx("2026-12-08T19:05:00Z"));
    expect(p3.toSend).toEqual([]);
  });
  it("writes a DEV article only on the article day, and never repeats a topic until all are used", () => {
    const p = planRun(readMarketingState(null), ctx("2026-12-11T20:00:00Z"));
    const devto = p.drafted.filter((d) => d.channel === "devto");
    expect(devto).toHaveLength(1);
    expect(devto[0].topicId).toBe("article-freezes");
    expect(devto[0].title).toMatch(/freezes/i);
  });
  it("only drafts connected channels and waits in review mode", () => {
    const s = readMarketingState({ settings: { mode: "review" } });
    const p1 = planRun(s, ctx("2026-12-07T08:00:00Z", { connected: new Set<ChannelId>(["linkedin"]) }));
    expect(p1.drafted.map((d) => d.channel)).toEqual(["linkedin"]);
    expect(planRun(p1.next, ctx("2026-12-08T19:00:00Z", { connected: new Set<ChannelId>(["linkedin"]) })).toSend).toEqual([]);
    const approved = applyFounderAction(p1.next, { kind: "approve", id: p1.drafted[0].id }, "2026-12-08T10:00:00Z")!;
    expect(planRun(approved, ctx("2026-12-08T19:00:00Z", { connected: new Set<ChannelId>(["linkedin"]) })).toSend).toHaveLength(1);
  });
  it("skips posts more than six hours late and holds drafts with issues", () => {
    const p1 = planRun(readMarketingState(null), ctx("2026-12-07T08:00:00Z"));
    const edited = applyFounderAction(p1.next, { kind: "edit", id: p1.drafted[0].id, text: "We are SOC 2 compliant" }, "2026-12-07T09:00:00Z")!;
    const late = planRun(edited, ctx("2026-12-09T02:00:00Z"));
    expect(late.toSend).toEqual([]);
    expect(late.lapsed).toHaveLength(3);
  });
  it("keeps X under the $2 monthly cap", () => {
    expect(xSpendAllows(12)).toBe(true);
    expect(xSpendAllows(133)).toBe(false);
    const p1 = planRun(readMarketingState(null), ctx("2026-12-07T08:00:00Z"));
    const p2 = planRun(p1.next, ctx("2026-12-08T19:00:00Z", { xPostsThisMonth: 133 }));
    expect(p2.toSend.map((i) => i.channel).sort()).toEqual(["instagram", "linkedin"]);
  });
  it("never retries an unknown send and records outcomes", () => {
    const p1 = planRun(readMarketingState(null), ctx("2026-12-07T08:00:00Z"));
    const p2 = planRun(p1.next, ctx("2026-12-08T19:00:00Z"));
    const [a, b] = p2.toSend;
    let s = recordSend(p2.next, a.id, { ok: true, url: "https://example.test/1" }, "2026-12-08T19:00:05Z");
    s = recordSend(s, b.id, { ok: false, error: "timeout", unknown: true }, "2026-12-08T19:00:05Z");
    expect(s.items.find((i) => i.id === a.id)?.status).toBe("published");
    expect(s.items.find((i) => i.id === b.id)?.status).toBe("unknown");
    const stuck = planRun(s, ctx("2026-12-08T21:00:00Z"));
    expect(stuck.toSend).toEqual([]);
    expect(stuck.next.items.filter((i) => i.status === "publishing")).toEqual([]);
    expect(xPostsInMonth(s, new Date("2026-12-20T00:00:00Z"))).toBeLessThanOrEqual(1);
  });
  it("accepts a V19 AI rewrite only when it passes every check", () => {
    const p1 = planRun(readMarketingState(null), ctx("2026-12-07T08:00:00Z"));
    const item = p1.drafted[0];
    expect(aiJobs(p1.next, new Date("2026-12-07T08:00:00Z")).length).toBe(3);
    expect(applyAiRewrite(item, { text: "Teams cut incidents by 80%. Screen shows sample data." }, "x").accepted).toBe(false);
    const ok = applyAiRewrite(item, { text: "Production waits for a second, different person. Screen shows sample data." }, "x");
    expect(ok.accepted).toBe(true);
    expect(ok.item.writer).toBe("v19-ai");
  });
  it("previews the next slot even for channels that are not connected", () => {
    const p = previewNext(readMarketingState(null), [], new Date("2026-12-06T10:00:00Z"));
    expect(p?.slot).toBe("2026-12-08T18:23:00.000Z");
    expect(p?.posts.map((x) => x.channel).sort()).toEqual(["instagram", "linkedin", "x"]);
  });
});

describe("X request signing", () => {
  it("matches the published OAuth 1.0a example signature", async () => {
    const { oauthHeader } = await import("../xOauth");
    const h = oauthHeader("POST", "https://api.twitter.com/1.1/statuses/update.json?include_entities=true",
      { apiKey: "xvz1evFS4wEEPTGEFPHBog", apiSecret: "kAcSOqF21Fu85e7zjz7ZN2U4ZRhfV3WpwPAoE3Z7kBw", accessToken: "370773112-GmHxMAgYyLbNEtIKZeRNFsMKPR9EyMZeS9weJAEb", accessSecret: "LswwdoUaIvS8ltyTt5jkRh4J50vUPVVHtR2YPi5kE" },
      "kYjzVBB8Y0ZFabxSWbWovY3uYSQ2pTgmZeNu2VS4cg", 1318622958, { status: "Hello Ladies + Gentlemen, a signed OAuth request!" });
    expect(h).toContain(`oauth_signature="${encodeURIComponent("hCtSmYh+iHYCEqBWrE7C7hYmtUk=")}"`);
  });
});
