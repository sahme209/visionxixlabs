import { describe, expect, it } from "vitest";
import { channelQuality, type SignupRecord, type UserOutcome } from "../channelQuality";

const rec = (userId: string, channel: SignupRecord["channel"], o: Partial<SignupRecord> = {}): SignupRecord => ({ userId, at: "2026-11-01T00:00:00.000Z", channel, landing: "/", campaign: null, ...o });
const out = (o: Partial<UserOutcome>): UserOutcome => ({ workspace: true, deployed: false, paying: false, paidCents: 0, ...o });

describe("channelQuality", () => {
  it("follows each channel to deployments and paying customers, most paying first", () => {
    const q = channelQuality(
      [rec("u1", "search", { landing: "/compare/harness" }), rec("u2", "search"), rec("u3", "hacker_news", { campaign: "launch" }), rec("u4", "hacker_news", { campaign: "launch" }), rec("u5", "hacker_news")],
      new Map([["u1", out({ deployed: true, paying: true, paidCents: 4_900 })], ["u3", out({ deployed: true })], ["u4", out({})]]),
      180,
    );
    expect(q.channels.map((c) => c.label)).toEqual(["Search", "Hacker News"]);
    expect(q.channels[0]).toMatchObject({ signups: 2, workspaces: 1, deployed: 1, paying: 1, paidCents: 4_900, deployedPct: 50, payingPct: 50 });
    expect(q.channels[1]).toMatchObject({ signups: 3, workspaces: 2, deployed: 1, paying: 0, payingPct: 0 });
    expect(q).toMatchObject({ signups: 5, deployed: 2, paying: 1, paidCents: 4_900, best: { label: "Search", paying: 1 } });
    expect(q.landings[0]).toEqual({ key: "/compare/harness", signups: 1, deployed: 1, paying: 1 });
    expect(q.campaigns).toEqual([{ key: "launch", signups: 2, deployed: 1, paying: 0 }]);
  });

  it("counts each person once, under their first recorded source, and names no best channel without a payer", () => {
    const q = channelQuality([rec("u1", "reddit", { at: "2026-11-02T00:00:00.000Z" }), rec("u1", "github", { at: "2026-11-01T00:00:00.000Z" })], new Map(), 90);
    expect(q.channels.map((c) => [c.label, c.signups])).toEqual([["GitHub", 1]]);
    expect(q.best).toBeNull();
    expect(channelQuality([], new Map(), 90)).toMatchObject({ signups: 0, channels: [], best: null });
  });
});
