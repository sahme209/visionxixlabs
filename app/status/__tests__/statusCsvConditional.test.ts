import { beforeEach, describe, expect, it, vi } from "vitest";

const findMany = vi.fn();
vi.mock("@/lib/db", () => ({ prisma: { statusIncident: { findMany: (...a: unknown[]) => findMany(...a) } } }));

const loadStatusHistory = vi.fn();
vi.mock("@/lib/status/statusHistory.server", () => ({ loadStatusHistory: (...a: unknown[]) => loadStatusHistory(...a) }));
vi.mock("@/lib/status/publicStatusBuilder", () => ({ buildPublicStatus: async () => ({ components: [] }) }));

const incidentsCsv = await import("../incidents.csv/route");
const historyCsv = await import("../history.csv/route");

const incident = (over: Record<string, unknown> = {}) => ({
  id: "inc_1", title: "Slow sign-in", impact: "minor", status: "resolved", components: ["web"],
  startedAt: new Date(Date.now() - 3 * 86_400_000), resolvedAt: new Date(Date.now() - 3 * 86_400_000 + 600_000),
  createdByUserId: null, _count: { updates: 2 }, updates: [{ createdAt: new Date(Date.now() - 3 * 86_400_000 + 60_000) }], ...over,
});

const get = (path: string, headers: Record<string, string> = {}) => new Request(`https://visionxixlabs.com${path}`, { headers });

describe("/status/incidents.csv conditional GET", () => {
  // Braces matter: a function returned from beforeEach runs as its teardown.
  beforeEach(() => { findMany.mockReset().mockResolvedValue([incident()]); });

  it("sends an ETag and answers 304 with no body while the file would be the same", async () => {
    const first = await incidentsCsv.GET(get("/status/incidents.csv"));
    expect(first.status).toBe(200);
    const etag = first.headers.get("etag");
    expect(etag).toMatch(/^"incidents-csv-[A-Za-z0-9_-]{32}"$/);
    expect(first.headers.get("last-modified")).toBeNull();
    const again = await incidentsCsv.GET(get("/status/incidents.csv", { "if-none-match": etag! }));
    expect(again.status).toBe(304);
    expect(await again.text()).toBe("");
    expect(again.headers.get("content-disposition")).toBeNull();
    expect(again.headers.get("cache-control")).toBe("public, max-age=300");
  });

  it("returns the full file once an incident changes", async () => {
    const first = await incidentsCsv.GET(get("/status/incidents.csv"));
    findMany.mockResolvedValue([incident({ _count: { updates: 3 } })]);
    const changed = await incidentsCsv.GET(get("/status/incidents.csv", { "if-none-match": first.headers.get("etag")! }));
    expect(changed.status).toBe(200);
    expect(await changed.text()).toContain("Slow sign-in");
  });

  it("never answers 304 to a failed read", async () => {
    findMany.mockRejectedValue(new Error("down"));
    const res = await incidentsCsv.GET(get("/status/incidents.csv", { "if-none-match": "*" }));
    expect(res.status).toBe(503);
  });

  it("ignores If-Modified-Since, since rows leave the window without a newer time", async () => {
    const res = await incidentsCsv.GET(get("/status/incidents.csv", { "if-modified-since": new Date().toUTCString() }));
    expect(res.status).toBe(200);
  });

  it("gives a filtered file its own tag", async () => {
    findMany.mockResolvedValue([]);
    const all = await incidentsCsv.GET(get("/status/incidents.csv"));
    const since = await incidentsCsv.GET(get("/status/incidents.csv?since=2026-12-01"));
    // Same rows, same body: the tag only describes the bytes, never the query.
    expect(since.headers.get("etag")).toBe(all.headers.get("etag"));
  });
});

describe("/status/history.csv conditional GET", () => {
  const bars = [{ date: "2026-12-08", state: "operational", checkedHours: 24, operationalHours: 24, incidentCount: 0 }];
  beforeEach(() => { loadStatusHistory.mockReset().mockResolvedValue({ bars, samples: [], incidents: [] }); });

  it("sends an ETag and answers 304 while the figures are the same", async () => {
    const first = await historyCsv.GET(get("/status/history.csv"));
    expect(first.status).toBe(200);
    const etag = first.headers.get("etag");
    expect(etag).toMatch(/^"history-csv-/);
    expect(first.headers.get("last-modified")).toBeNull();
    const again = await historyCsv.GET(get("/status/history.csv", { "if-none-match": etag! }));
    expect(again.status).toBe(304);
    expect(await again.text()).toBe("");
  });

  it("returns the file again once a figure changes", async () => {
    const first = await historyCsv.GET(get("/status/history.csv"));
    loadStatusHistory.mockResolvedValue({ bars: [{ ...bars[0], operationalHours: 23 }], samples: [], incidents: [] });
    const changed = await historyCsv.GET(get("/status/history.csv", { "if-none-match": first.headers.get("etag")! }));
    expect(changed.status).toBe(200);
  });

  it("never answers 304 when history can't be read", async () => {
    loadStatusHistory.mockResolvedValue(null);
    const res = await historyCsv.GET(get("/status/history.csv", { "if-none-match": "*" }));
    expect(res.status).toBe(503);
  });
});
