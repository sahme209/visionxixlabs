import { describe, expect, it } from "vitest";
import { inV19Strip, orderStrips } from "../inV19";

const now = new Date("2026-12-09T12:00:00Z");
const hoursAgo = (h: number) => new Date(now.getTime() - h * 3_600_000);

describe("inV19Strip", () => {
  it("says what a repository uses, with the place to open it", () => {
    const s = inV19Strip({
      repository: "acme/web",
      hostingApps: [{ id: "app1", name: "web" }],
      runnerJobs: [{ status: "failed", finishedAt: hoursAgo(5), createdAt: hoursAgo(5) }, { status: "succeeded", finishedAt: hoursAgo(2), createdAt: hoursAgo(2) }],
      watchServices: [{ id: "w1", name: "web prod" }],
      secretNames: ["db_password", "db_password", "stripe_key"],
      openTickets: 2,
    }, now);
    expect(s.items.map((i) => [i.service, i.state, i.line])).toEqual([
      ["hosting", "on", "Runs as web"],
      ["runner", "on", "Latest tests passed 2 h ago"],
      ["watch", "on", "Watched as web prod"],
      ["secrets", "on", "Reads 2 secrets"],
      ["tickets", "on", "2 change tickets open"],
    ]);
    expect(s.items[0].href).toBe("/control/hosting/apps/app1");
    expect(s.summary).toBe("Uses 4 of 4 V19 services");
    expect(s.items.every((i) => i.action === null)).toBe(true);
  });

  it("offers the free first step for a service that is off, never a price", () => {
    const s = inV19Strip({ repository: "acme/api", hostingApps: [], runnerJobs: [], watchServices: [], secretNames: [], openTickets: 0 }, now);
    expect(s.items.map((i) => i.action)).toEqual(["Host it", "Run tests on V19", "Watch it", "Keep a secret in V19"]);
    expect(s.items[0].href).toBe("/control/hosting/new?repo=acme%2Fapi");
    expect(s.summary).toBe("Uses no V19 services yet");
    expect(JSON.stringify(s)).not.toMatch(/\$|price|risk/i);
  });

  it("never turns an unread fact into off or zero", () => {
    const s = inV19Strip({ repository: "acme/api", hostingApps: [{ id: "a", name: "api" }] }, now);
    expect(s.items.map((i) => i.state)).toEqual(["on", "unknown", "unknown", "unknown"]);
    expect(s.items.slice(1).every((i) => i.action === null && i.line === "Not known right now")).toBe(true);
    expect(s.summary).toBe("Uses 1 of the 1 V19 services we could read");
    expect(inV19Strip({ repository: "x/y" }, now).summary).toBe("Not known right now");
  });

  it("describes a running or waiting test job", () => {
    expect(inV19Strip({ repository: "a/b", runnerJobs: [{ status: "running", finishedAt: null, createdAt: hoursAgo(0.1) }] }, now).items[1].line).toBe("Tests running now");
    expect(inV19Strip({ repository: "a/b", runnerJobs: [{ status: "queued", finishedAt: null, createdAt: hoursAgo(0.1) }] }, now).items[1].line).toBe("Tests waiting for a runner");
  });

  it("orders repositories using the most first", () => {
    const a = inV19Strip({ repository: "a/a", hostingApps: [], runnerJobs: [], watchServices: [], secretNames: [] }, now);
    const b = inV19Strip({ repository: "b/b", hostingApps: [{ id: "1", name: "b" }], runnerJobs: [], watchServices: [], secretNames: [] }, now);
    expect(orderStrips([a, b]).map((s) => s.repository)).toEqual(["b/b", "a/a"]);
  });
});
