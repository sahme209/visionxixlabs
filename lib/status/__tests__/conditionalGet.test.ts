import { beforeEach, describe, expect, it, vi } from "vitest";
import { bodyEtag, conditionalResponse, httpDate, notModifiedSince } from "@/lib/status/conditionalGet";

const state = vi.hoisted(() => ({
  incidents: [] as Array<Record<string, unknown>>,
  maintenances: [] as Array<Record<string, unknown>>,
  verdict: "operational",
}));

vi.mock("@/lib/db", () => ({
  prisma: {
    statusIncident: { findMany: vi.fn(async () => state.incidents) },
    statusMaintenance: { findMany: vi.fn(async () => state.maintenances) },
  },
}));
vi.mock("@/lib/status/publicStatusBuilder", () => ({
  buildPublicStatus: vi.fn(async () => ({
    generatedAt: new Date().toISOString(),
    overall: state.verdict,
    components: [{ id: "billing_plane", label: "Billing", detail: "ok", verdict: state.verdict }],
  })),
}));

const feed = await import("@/app/status/feed.xml/route");
const ics = await import("@/app/status/maintenance.ics/route");
const badge = await import("@/app/status/badge.svg/route");

const req = (path: string, etag?: string) =>
  new Request(`https://visionxixlabs.com${path}`, etag ? { headers: { "if-none-match": etag } } : {});

describe("bodyEtag", () => {
  it("hashes the body, leaving out only the ignored value", () => {
    expect(bodyEtag("x", "a1b")).toMatch(/^"x-[A-Za-z0-9_-]{32}"$/);
    expect(bodyEtag("x", "a1b", "1")).toBe(bodyEtag("x", "a2b", "2"));
    expect(bodyEtag("x", "a1b")).not.toBe(bodyEtag("x", "a2b"));
  });
});

describe("conditionalResponse", () => {
  const headers = { "content-type": "text/plain", "content-disposition": "inline", "cache-control": "public, max-age=60", "access-control-allow-origin": "*" };
  it("answers 200 with the body and an ETag exposed to other sites", async () => {
    const res = conditionalResponse(req("/x"), "hello", headers, { prefix: "t" });
    expect(res.status).toBe(200);
    expect(await res.text()).toBe("hello");
    expect(res.headers.get("etag")).toBe(bodyEtag("t", "hello"));
    expect(res.headers.get("access-control-expose-headers")).toBe("etag");
  });
  it("answers 304 with no body, keeping cache and CORS headers but not body headers", async () => {
    const res = conditionalResponse(req("/x", bodyEtag("t", "hello")), "hello", headers, { prefix: "t" });
    expect(res.status).toBe(304);
    expect(await res.text()).toBe("");
    expect(res.headers.get("cache-control")).toBe("public, max-age=60");
    expect(res.headers.get("access-control-allow-origin")).toBe("*");
    expect(res.headers.get("content-type")).toBeNull();
    expect(res.headers.get("content-disposition")).toBeNull();
  });
  it("does not expose the tag when the answer is not shared with other sites", () => {
    const res = conditionalResponse(req("/x"), "hello", { "cache-control": "no-store" }, { prefix: "t" });
    expect(res.headers.get("access-control-expose-headers")).toBeNull();
  });
});

describe("If-Modified-Since (RFC 9110 §13.1.3, §13.2.2)", () => {
  const changed = new Date("2026-12-08T10:00:00.700Z");
  const now = new Date("2026-12-09T00:00:00Z");
  const ims = (since: string, extra: Record<string, string> = {}, method = "GET") =>
    new Request("https://visionxixlabs.com/status/feed.xml", { method, headers: { "if-modified-since": since, ...extra } });

  it("is not modified at or after the newest change, compared in whole seconds", () => {
    expect(notModifiedSince(ims(httpDate(changed)!), changed, now)).toBe(true);
    expect(notModifiedSince(ims("Tue, 08 Dec 2026 11:00:00 GMT"), changed, now)).toBe(true);
    expect(notModifiedSince(ims("Tue, 08 Dec 2026 09:59:59 GMT"), changed, now)).toBe(false);
  });
  it("lets If-None-Match decide whenever it is sent, even with a matching date", () => {
    expect(notModifiedSince(ims(httpDate(changed)!, { "if-none-match": '"other"' }), changed, now)).toBe(false);
  });
  it("ignores unreadable dates, future dates, other methods and a missing modification time", () => {
    expect(notModifiedSince(ims("yesterday"), changed, now)).toBe(false);
    expect(notModifiedSince(ims("Fri, 01 Jan 2027 00:00:00 GMT"), changed, now)).toBe(false);
    expect(notModifiedSince(ims(httpDate(changed)!, {}, "POST"), changed, now)).toBe(false);
    expect(notModifiedSince(ims(httpDate(changed)!), undefined, now)).toBe(false);
    expect(notModifiedSince(new Request("https://visionxixlabs.com/x"), changed, now)).toBe(false);
  });
  it("sends Last-Modified and answers 304 to a matching If-Modified-Since", () => {
    const first = conditionalResponse(new Request("https://visionxixlabs.com/x"), "hello", {}, { prefix: "t", lastModified: changed });
    expect(first.headers.get("last-modified")).toBe("Tue, 08 Dec 2026 10:00:00 GMT");
    const again = conditionalResponse(ims(first.headers.get("last-modified")!), "hello", {}, { prefix: "t", lastModified: changed });
    expect(again.status).toBe(304);
    expect(again.headers.get("last-modified")).toBe("Tue, 08 Dec 2026 10:00:00 GMT");
  });
  it("sends no Last-Modified when there is no modification time", () => {
    const res = conditionalResponse(ims("Tue, 08 Dec 2026 10:00:00 GMT"), "hello", {}, { prefix: "t" });
    expect(res.status).toBe(200);
    expect(res.headers.get("last-modified")).toBeNull();
  });
});

describe("status feeds answer 304 while unchanged", () => {
  beforeEach(() => {
    state.incidents = [];
    state.maintenances = [];
    state.verdict = "operational";
  });

  it("incident feed: 304 for an empty feed a second later, 200 once an incident is posted", async () => {
    const first = await feed.GET(req("/status/feed.xml"));
    const etag = first.headers.get("etag")!;
    await new Promise((r) => setTimeout(r, 5));
    expect((await feed.GET(req("/status/feed.xml", etag))).status).toBe(304);
    const at = new Date("2026-12-08T10:00:00Z");
    state.incidents = [{ id: "inc1", title: "Slow sign-in", impact: "minor", status: "investigating", startedAt: at, updatedAt: at, updates: [] }];
    const changed = await feed.GET(req("/status/feed.xml", etag));
    expect(changed.status).toBe(200);
    expect(await changed.text()).toContain("Slow sign-in");
  });

  it("incident feed: Last-Modified is the newest change, and If-Modified-Since earns 304 until an incident changes", async () => {
    expect((await feed.GET(req("/status/feed.xml"))).headers.get("last-modified")).toBeNull();
    const older = new Date("2026-12-01T08:00:00Z");
    const newer = new Date("2026-12-07T09:00:00Z");
    // The older incident was resolved after the newer one started: that is the feed's newest change.
    state.incidents = [
      { id: "inc2", title: "Webhooks late", impact: "minor", status: "investigating", startedAt: newer, updatedAt: newer, updates: [] },
      { id: "inc1", title: "Slow sign-in", impact: "minor", status: "resolved", startedAt: older, updatedAt: new Date("2026-12-08T12:00:00Z"), updates: [] },
    ];
    const first = await feed.GET(req("/status/feed.xml"));
    const lastModified = first.headers.get("last-modified")!;
    expect(lastModified).toBe("Tue, 08 Dec 2026 12:00:00 GMT");
    expect(await first.text()).toContain("<updated>2026-12-08T12:00:00.000Z</updated>\n  <entry>");
    const since = new Request("https://visionxixlabs.com/status/feed.xml", { headers: { "if-modified-since": lastModified } });
    expect((await feed.GET(since)).status).toBe(304);
    state.incidents[1] = { ...state.incidents[1], updatedAt: new Date("2026-12-08T13:00:00Z") };
    expect((await feed.GET(since)).status).toBe(200);
  });

  it("maintenance calendar: sends no Last-Modified, so only its exact ETag decides", async () => {
    const start = new Date(Date.now() + 86_400_000);
    state.maintenances = [{ id: "m1", title: "Database upgrade", body: "", status: "scheduled", components: [], scheduledFor: start, scheduledUntil: new Date(start.getTime() + 3_600_000), updatedAt: new Date("2026-12-08T09:00:00Z") }];
    const res = await ics.GET(new Request("https://visionxixlabs.com/status/maintenance.ics", { headers: { "if-modified-since": new Date().toUTCString() } }));
    expect(res.headers.get("last-modified")).toBeNull();
    expect(res.status).toBe(200);
  });

  it("maintenance calendar: 304 while unchanged, 200 when a window is scheduled", async () => {
    const etag = (await ics.GET(req("/status/maintenance.ics"))).headers.get("etag")!;
    expect((await ics.GET(req("/status/maintenance.ics", etag))).status).toBe(304);
    const start = new Date(Date.now() + 86_400_000);
    state.maintenances = [{ id: "m1", title: "Database upgrade", body: "", status: "scheduled", components: [], scheduledFor: start, scheduledUntil: new Date(start.getTime() + 3_600_000), updatedAt: new Date("2026-12-08T09:00:00Z") }];
    expect((await ics.GET(req("/status/maintenance.ics", etag))).status).toBe(200);
  });

  it("status badge: 304 while the status holds, 200 when it changes", async () => {
    const etag = (await badge.GET(req("/status/badge.svg"))).headers.get("etag")!;
    expect((await badge.GET(req("/status/badge.svg", etag))).status).toBe(304);
    state.verdict = "major_outage";
    const changed = await badge.GET(req("/status/badge.svg", etag));
    expect(changed.status).toBe(200);
    expect(changed.headers.get("etag")).not.toBe(etag);
  });
});
