import { describe, expect, it } from "vitest";
import { attentionHeadline, attentionItems, type AttentionApp, type AttentionServer } from "../hostingAttention";

const now = new Date("2026-12-07T12:00:00Z");
const server = (over: Partial<AttentionServer> = {}): AttentionServer => ({ id: "s1", name: "web-1", health: "online", lastSeenAt: now, enrollmentOpen: false, load: { diskUsedMb: 10_000, diskTotalMb: 100_000 }, ...over });
const env = (over: Partial<AttentionApp["environments"][number]> = {}): AttentionApp["environments"][number] => ({
  targetId: "t-prod", environmentName: "Production", tier: "prod", serverName: "web-1",
  running: { commitSha: "aaaaaaa1111", at: now }, last: { id: "r1", status: "healthy", commitSha: "aaaaaaa1111", at: now }, canary: null, ...over });
const app = (over: Partial<AttentionApp> = {}): AttentionApp => ({ id: "app1", name: "web", environments: [env()], traffic: { requests: 1000, errorRate: 0.001 }, firing: [], ...over });

describe("attentionItems", () => {
  it("is empty when everything is healthy", () => {
    expect(attentionItems({ servers: [server()], apps: [app()] }, now)).toEqual([]);
    expect(attentionHeadline([])).toBeNull();
  });

  it("puts a firing alert first, with a link to the app's observability tab", () => {
    const items = attentionItems({ servers: [server()], apps: [app({ firing: [{ id: "al1", kind: "down", summary: "The health path failed two checks in a row.", startedAt: new Date(now.getTime() - 5 * 60_000), environmentName: "Production" }] })] }, now);
    expect(items[0]).toMatchObject({ level: "now", title: "web Production is down", action: { kind: "link", href: "/control/hosting/apps/app1?tab=observability" } });
    expect(items[0].detail).toContain("Since 5 min ago");
  });

  it("treats a failed production deploy as now and a failed staging deploy as worth a look, linking the exact deployment", () => {
    const items = attentionItems({ servers: [server()], apps: [app({ environments: [
      env({ targetId: "t-stage", environmentName: "Staging", tier: "stage", last: { id: "r9", status: "failed", commitSha: "bbbbbbb2222", at: now } }),
      env({ last: { id: "r8", status: "failed", commitSha: "ccccccc3333", at: now } }),
    ] })] }, now);
    expect(items.map((i) => [i.level, i.key])).toEqual([["now", "failed:t-prod"], ["soon", "failed:t-stage"]]);
    expect(items[0].detail).toBe("Production still serves aaaaaaa, so users see no change.");
    expect(items[0].action).toEqual({ kind: "link", label: "See why", href: "/control/hosting/apps/app1?tab=deployments&rollout=r8" });
  });

  it("puts the plain-words cause of a failed deploy first", () => {
    const items = attentionItems({ servers: [server()], apps: [app({ environments: [env({ last: { id: "r8", status: "failed", commitSha: "ccccccc3333", at: now, why: "The app listens on port 3000, but V19 sends traffic to 8080" } })] })] }, now);
    expect(items[0].detail).toBe("The app listens on port 3000, but V19 sends traffic to 8080. Production still serves aaaaaaa, so users see no change.");
  });

  it("lists a custom domain that needs a DNS change as waiting on you, with the Domains tab", () => {
    const one = attentionItems({ servers: [server()], apps: [app({ environments: [env({ domainsNeedingDns: [{ domain: "shop.example.com", headline: "Add an A record at your DNS provider" }] })] })] }, now);
    expect(one[0]).toMatchObject({ level: "you", title: "shop.example.com needs a DNS change", action: { href: "/control/hosting/apps/app1?tab=domains" } });
    expect(one[0].detail).toBe("Add an A record at your DNS provider. Visitors can't reach web Production there until it's done.");
    const two = attentionItems({ servers: [server()], apps: [app({ environments: [env({ domainsNeedingDns: [{ domain: "a.example.com", headline: "x" }, { domain: "b.example.com", headline: "y" }] })] })] }, now);
    expect(two[0].title).toBe("2 domains on web Production need a DNS change");
  });

  it("lists a hand-moved gradual rollout as waiting on you with the next step, and the last step as send all traffic", () => {
    const step0 = attentionItems({ servers: [server()], apps: [app({ environments: [env({ canary: { rolloutId: "c1", commitSha: "ddddddd4444", percent: 20, steps: [20, 60], step: 0, byHand: true } })] })] }, now);
    expect(step0[0]).toMatchObject({ level: "you", title: "ddddddd is on 20% of web Production, waiting for you", action: { kind: "canary", step: "advance", percent: 60, label: "Next step: 60%" } });
    const last = attentionItems({ servers: [server()], apps: [app({ environments: [env({ canary: { rolloutId: "c1", commitSha: "ddddddd4444", percent: 60, steps: [20, 60], step: 1, byHand: true } })] })] }, now);
    expect(last[0].action).toMatchObject({ kind: "canary", step: "promote", label: "Send all traffic" });
    const offline = attentionItems({ servers: [], apps: [app({ environments: [env({ serverHealth: "offline", canary: { rolloutId: "c1", commitSha: "ddddddd4444", percent: 20, steps: [20, 60], step: 0, byHand: true } })] })] }, now);
    expect(offline[0].detail).toContain("web-1 is offline, so a step takes effect when it checks in again.");
  });

  it("does not list a timed gradual rollout: it moves and rolls back on its own", () => {
    expect(attentionItems({ servers: [server()], apps: [app({ environments: [env({ canary: { rolloutId: "c1", commitSha: "ddddddd4444", percent: 20, steps: [20, 60], step: 0, byHand: false } })] })] }, now)).toEqual([]);
  });

  it("raises an offline server with apps on it as now, naming what runs there; an empty one only as worth a look", () => {
    const busy = attentionItems({ servers: [server({ health: "offline", lastSeenAt: new Date(now.getTime() - 3 * 3600_000) })], apps: [app()] }, now);
    expect(busy[0]).toMatchObject({ level: "now", title: "web-1 stopped checking in", action: { href: "#server-s1" } });
    expect(busy[0].detail).toBe("web Production run there. Last heard from 3 h ago.");
    const empty = attentionItems({ servers: [server({ health: "offline" })], apps: [] }, now);
    expect(empty[0].level).toBe("soon");
  });

  it("lets an app page point a server's action at its own Server tab", () => {
    const items = attentionItems({ servers: [server({ health: "offline" })], apps: [app()] }, now, { serverHref: () => "/control/hosting/apps/app1?tab=metrics" });
    expect(items[0].action).toMatchObject({ kind: "link", href: "/control/hosting/apps/app1?tab=metrics" });
  });

  it("asks for the install command on a server that never checked in", () => {
    const items = attentionItems({ servers: [server({ health: "waiting_for_agent", enrollmentOpen: false, load: null })], apps: [] }, now);
    expect(items[0]).toMatchObject({ level: "you", action: { label: "Get a new command" } });
  });

  it("flags a filling disk as worth a look and a nearly full one as now", () => {
    expect(attentionItems({ servers: [server({ load: { diskUsedMb: 92, diskTotalMb: 100 } })], apps: [] }, now)[0]).toMatchObject({ level: "soon", title: "web-1's disk is 92% full" });
    expect(attentionItems({ servers: [server({ load: { diskUsedMb: 98, diskTotalMb: 100 } })], apps: [] }, now)[0].level).toBe("now");
  });

  it("notes a high error rate only when there is real traffic and no error alert already firing", () => {
    expect(attentionItems({ servers: [], apps: [app({ traffic: { requests: 400, errorRate: 0.08 } })] }, now)[0]).toMatchObject({ level: "soon", title: "web returned server errors on 8% of requests today" });
    expect(attentionItems({ servers: [], apps: [app({ traffic: { requests: 10, errorRate: 0.5 } })] }, now)).toEqual([]);
    const withAlert = attentionItems({ servers: [], apps: [app({ traffic: { requests: 400, errorRate: 0.08 }, firing: [{ id: "a", kind: "error_rate", summary: "x", startedAt: now, environmentName: "Production" }] })] }, now);
    expect(withAlert.map((i) => i.key)).toEqual(["alert:a"]);
  });

  it("orders now before waiting before worth a look, production before other tiers, oldest first", () => {
    const items = attentionItems({ servers: [server({ load: { diskUsedMb: 91, diskTotalMb: 100 } })], apps: [app({ environments: [
      env({ targetId: "t-dev", environmentName: "Dev", tier: "dev", last: { id: "x", status: "failed", commitSha: "eeeeeee", at: now }, canary: { rolloutId: "c2", commitSha: "fffffff", percent: 10, steps: [10], step: 0, byHand: true } }),
    ], firing: [
      { id: "new", kind: "slow", summary: "s", startedAt: new Date(now.getTime() - 60_000), environmentName: "Dev" },
      { id: "old", kind: "down", summary: "d", startedAt: new Date(now.getTime() - 600_000), environmentName: "Dev" },
    ] })] }, now);
    expect(items.map((i) => i.key)).toEqual(["alert:old", "alert:new", "canary:c2", "disk:s1", "failed:t-dev"]);
    expect(attentionHeadline(items)).toBe("2 things need you now, 1 waiting on you");
  });

  it("ignores removed servers", () => {
    expect(attentionItems({ servers: [server({ health: "revoked" })], apps: [] }, now)).toEqual([]);
  });
});
