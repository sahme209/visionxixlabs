import { describe, expect, it } from "vitest";
import { engineJobView, type EngineRun } from "../engineStatus";
import { planEngineRecovery, recoveryLine, rerunConfigured } from "../engineRecovery";

const now = new Date("2026-12-07T10:07:00Z");
const minAgo = (m: number) => new Date(now.getTime() - m * 60_000);
const run = (m: number, outcome: EngineRun["outcome"]): EngineRun => ({ startedAt: minAgo(m), finishedAt: minAgo(m), outcome, durationMs: 2_000, note: null });
const failing = engineJobView({ path: "/api/cron/webhook-queue", schedule: "*/5 * * * *" }, [run(2, "failed"), run(7, "failed")], now);
const unsafe = engineJobView({ path: "/api/cron/customer-notices", schedule: "*/5 * * * *" }, [run(2, "failed")], now);
const healthy = engineJobView({ path: "/api/cron/seal-audit", schedule: "*/5 * * * *" }, [run(2, "ok")], now);
const decide = (tries: Date[], job = failing) => planEngineRecovery([job], new Map([[job.path, tries]]), now)[0];

describe("recovery line on the Engine page", () => {
  it("says nothing about a healthy job", () => {
    expect(planEngineRecovery([healthy], new Map(), now)).toEqual([]);
    expect(recoveryLine(undefined, null, now)).toBeNull();
  });

  it("before any try: the watchdog will re-run it", () => {
    expect(recoveryLine(decide([]), null, now)).toBe("V19 will re-run it by itself at the next watchdog check (hourly, at :35).");
  });

  it("after a try: when, how it answered, and when the next try is", () => {
    expect(recoveryLine(decide([minAgo(20)]), { at: minAgo(20), outcome: "http_500" }, now))
      .toBe("V19 re-ran it once by itself. The last try, 20 min ago, got error 500. Next try in about 40 min, at the first watchdog check after that.");
    expect(recoveryLine(decide([minAgo(20)]), { at: minAgo(20), outcome: "timeout" }, now)).toContain("ran out of time");
    expect(recoveryLine(decide([minAgo(20)]), { at: minAgo(20), outcome: null }, now)).toContain("is still being checked");
  });

  it("once tries are used up: a person is needed", () => {
    expect(recoveryLine(decide([minAgo(10), minAgo(130), minAgo(200)]), { at: minAgo(10), outcome: "ok" }, now))
      .toBe("V19 re-ran it 3 times by itself and it still doesn't work, so it needs a person. The last try, 10 min ago, answered OK.");
  });

  it("explains jobs it won't or can't re-run", () => {
    expect(recoveryLine(decide([], unsafe), null, now)).toBe("V19 won't re-run this one by itself: a second run could repeat what it does.");
    const d = planEngineRecovery([failing], new Map(), now, new Set())[0];
    expect(recoveryLine(d, null, now, false)).toBe("V19 can't re-run it by itself here: no cron secret or https app address is known.");
  });

  it("re-runs only with a cron secret and an https app address", () => {
    expect(rerunConfigured("s3cret", "https://visionxixlabs.com")).toBe(true);
    expect(rerunConfigured(undefined, "https://visionxixlabs.com")).toBe(false);
    expect(rerunConfigured("s3cret", "http://localhost:3000")).toBe(false);
  });
});

describe("where the watchdog calls its own jobs", () => {
  it("uses the configured https app address, else Vercel's production domain", async () => {
    const { engineBaseUrl } = await import("../engineRecovery");
    expect(engineBaseUrl({ APP_URL: "https://visionxixlabs.com/" })).toBe("https://visionxixlabs.com");
    expect(engineBaseUrl({ NEXTAUTH_URL: "https://visionxixlabs.com", VERCEL_PROJECT_PRODUCTION_URL: "x.vercel.app" })).toBe("https://visionxixlabs.com");
    expect(engineBaseUrl({ VERCEL_PROJECT_PRODUCTION_URL: "visionxixlabs.com" })).toBe("https://visionxixlabs.com");
    expect(engineBaseUrl({ APP_URL: "http://localhost:3000", VERCEL_PROJECT_PRODUCTION_URL: "visionxixlabs.com" })).toBeNull();
    expect(engineBaseUrl({})).toBeNull();
  });
});
