import { describe, expect, it } from "vitest";
import { angleFor, picksDue, rankHits, readHnPicks, type HnHit } from "../hnPicks";

const now = new Date("2026-12-14T13:00:00Z"); // Monday
const s = Math.floor(now.getTime() / 1000);
const hit = (id: string, title: string, points: number, comments: number, hoursAgo: number, url?: string): HnHit =>
  ({ objectID: id, title, points, num_comments: comments, created_at_i: s - hoursAgo * 3600, url });

describe("HN picks", () => {
  it("ranks active, recent, on-topic threads and drops old, quiet, duplicate and blocked ones", () => {
    const picks = rankHits([
      hit("1", "Our rollback took 4 hours", 120, 80, 3, "https://example.com/a"),
      hit("1", "Our rollback took 4 hours", 120, 80, 3),
      hit("2", "Show HN: a cat picture site", 120, 80, 3),
      hit("3", "Deploy freezes at scale", 2, 0, 2),
      hit("4", "AI agents in production", 50, 40, 40),
      hit("5", "Optum deployment outage", 300, 200, 1),
      hit("6", "GitHub Actions approval gates", 30, 10, 6, "http://insecure.example"),
    ], now);
    expect(picks.map((p) => p.id)).toEqual(["1", "2", "6"]);
    expect(picks[0]).toMatchObject({ hnUrl: "https://news.ycombinator.com/item?id=1", link: "https://example.com/a" });
    expect(picks[2].link).toBeNull();
  });
  it("suggests an angle by topic", () => {
    expect(angleFor("Postmortem of our outage")).toMatch(/rollback/);
    expect(angleFor("Weekend project")).toMatch(/non-promotional/);
  });
  it("runs once per weekday from 12:00 UTC", () => {
    const empty = readHnPicks(null);
    expect(picksDue(empty, now)).toBe(true);
    expect(picksDue({ ...empty, day: "2026-12-14" }, now)).toBe(false);
    expect(picksDue(empty, new Date("2026-12-14T11:59:00Z"))).toBe(false);
    expect(picksDue(empty, new Date("2026-12-13T13:00:00Z"))).toBe(false);
  });
  it("reads a damaged document safely", () => {
    expect(readHnPicks({ day: 5, picks: [null, { id: "x", title: "t" }] })).toEqual({ day: null, generatedAt: null, picks: [{ id: "x", title: "t" }] });
  });
});
