import { describe, expect, it } from "vitest";
import { anythingMoving, flagAttention, rolloutTrack, sortByAttention, untilText, type AttentionFlag, type AttentionFlip } from "../flagAttention";

const now = new Date("2026-12-07T12:00:00Z");
const flip = (o: Partial<AttentionFlip>): AttentionFlip => ({ id: "f", environment: "Production", enabled: true, status: "rolling_out", steps: [10, 50, 100], currentStep: 0, currentPercent: 10, scheduledFor: null, nextStepAt: null, holdReason: null, blockedReason: null, revertedReason: null, createdAt: "2026-12-07T11:00:00Z", completedAt: null, ...o });
const flag = (key: string, open: AttentionFlip | null, recent: AttentionFlip[] = [], tier = "prod"): AttentionFlag => ({
  key, name: key, recentFlips: recent,
  environments: [{ environment: "Production", tier, state: { enabled: !!open, rolloutPercent: open?.currentPercent ?? 0 }, openFlip: open }],
});

describe("flagAttention", () => {
  it("puts a change waiting for approval first, as something to act on", () => {
    expect(flagAttention(flag("a", flip({ status: "awaiting_approval" })), now)).toEqual({ level: "act", environment: "Production", headline: "Waiting for a second person to approve turning it on in Production." });
  });
  it("names a fresh automatic revert with its reason", () => {
    const a = flagAttention(flag("a", null, [flip({ status: "reverted", revertedReason: "checkout-api: health check failing", completedAt: "2026-12-07T10:00:00Z" })]), now);
    expect(a.level).toBe("act");
    expect(a.headline).toBe("V19 turned it back off in Production: checkout-api: health check failing");
  });
  it("lets an old revert or refusal go quiet after a day", () => {
    const old = { completedAt: "2026-12-05T10:00:00Z", createdAt: "2026-12-05T10:00:00Z" };
    expect(flagAttention(flag("a", null, [flip({ status: "reverted", ...old }), flip({ status: "blocked", ...old })]), now).level).toBe("calm");
  });
  it("says where a rollout is and when the next step comes", () => {
    expect(flagAttention(flag("a", flip({ currentPercent: 50, currentStep: 1, nextStepAt: "2026-12-07T12:12:00Z" })), now).headline).toBe("Rolling out in Production: 50% now, next step in 12 min.");
  });
  it("shows a freeze hold as paused, not failed", () => {
    expect(flagAttention(flag("a", flip({ holdReason: "deployment freeze until 13:00" })), now)).toMatchObject({ level: "watch", headline: "Paused at 10% in Production: deployment freeze until 13:00" });
  });
  it("tells when a scheduled change starts", () => {
    expect(flagAttention(flag("a", flip({ status: "scheduled", currentStep: -1, currentPercent: null, scheduledFor: "2026-12-07T15:00:00Z" })), now).headline).toBe("Turns on in Production in 3 h.");
  });
  it("is calm with nothing in flight", () => {
    expect(flagAttention(flag("a", null), now)).toEqual({ level: "calm", headline: "" });
  });
});

describe("sortByAttention", () => {
  it("orders act, then watch, then calm, keeping server order within a level", () => {
    const flags = [flag("calm1", null), flag("rolling", flip({})), flag("calm2", null), flag("waiting", flip({ status: "awaiting_approval" }))];
    expect(sortByAttention(flags, now).map(x => x.flag.key)).toEqual(["waiting", "rolling", "calm1", "calm2"]);
  });
});

describe("rolloutTrack", () => {
  it("marks done, current and next steps", () => {
    expect(rolloutTrack({ state: { enabled: true, rolloutPercent: 50 }, openFlip: flip({ currentStep: 1, currentPercent: 50 }) })).toEqual([
      { percent: 10, state: "done" }, { percent: 50, state: "current" }, { percent: 100, state: "next" }]);
  });
  it("shows what is served now when nothing is running", () => {
    expect(rolloutTrack({ state: { enabled: true, rolloutPercent: 100 }, openFlip: null })).toEqual([{ percent: 100, state: "current" }]);
    expect(rolloutTrack({ state: { enabled: false, rolloutPercent: 0 }, openFlip: null })).toEqual([{ percent: 0, state: "current" }]);
  });
  it("shows a pending turn-off as one step to 0", () => {
    expect(rolloutTrack({ state: { enabled: true, rolloutPercent: 100 }, openFlip: flip({ enabled: false, status: "awaiting_approval", currentStep: -1 }) })).toEqual([{ percent: 0, state: "next" }]);
  });
});

describe("helpers", () => {
  it("untilText rounds to minutes, hours and days", () => {
    expect(untilText("2026-12-07T12:00:30Z", now)).toBe("now");
    expect(untilText("2026-12-07T12:45:00Z", now)).toBe("in 45 min");
    expect(untilText("2026-12-10T12:00:00Z", now)).toBe("in 3 days");
    expect(untilText(null, now)).toBe("");
  });
  it("anythingMoving is true only while a change is open", () => {
    expect(anythingMoving([flag("a", null)])).toBe(false);
    expect(anythingMoving([flag("a", flip({}))])).toBe(true);
  });
});
