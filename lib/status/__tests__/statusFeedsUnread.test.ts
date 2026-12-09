import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ fail: false }));

vi.mock("@/lib/db", () => ({
  prisma: {
    statusIncident: { findMany: vi.fn(async () => { if (state.fail) throw new Error("db down"); return []; }) },
    statusMaintenance: { findMany: vi.fn(async () => { if (state.fail) throw new Error("db down"); return []; }) },
  },
}));

const feed = await import("@/app/status/feed.xml/route");
const ics = await import("@/app/status/maintenance.ics/route");

const req = (path: string, headers: Record<string, string> = {}) => new Request(`https://visionxixlabs.com${path}`, { headers });

describe("status feeds never answer empty when their list can't be read", () => {
  beforeEach(() => { state.fail = false; });

  for (const [name, route, path, title] of [
    ["Atom feed", feed, "/status/feed.xml", "Incidents could not be read"],
    ["maintenance calendar", ics, "/status/maintenance.ics", "Maintenance could not be read"],
  ] as const) {
    it(`${name}: 503 problem details, not an empty ${name}`, async () => {
      state.fail = true;
      const res = await route.GET(req(path));
      expect(res.status).toBe(503);
      expect(res.headers.get("content-type")).toBe("application/problem+json");
      expect(res.headers.get("cache-control")).toBe("no-store");
      expect(res.headers.get("retry-after")).toBe("60");
      expect(res.headers.get("access-control-allow-origin")).toBe("*");
      expect(res.headers.get("access-control-expose-headers")).toContain("retry-after");
      expect(res.headers.get("etag")).toBeNull();
      expect(res.headers.get("last-modified")).toBeNull();
      const body = await res.json();
      expect(body).toMatchObject({ status: 503, title, instance: path });
      expect(body.type).toMatch(/\/docs\/status-notifications#feeds$/);
      expect(body.detail).toMatch(/try again in a minute/);
    });

    it(`${name}: a saved ETag never turns a failed read into 304`, async () => {
      const ok = await route.GET(req(path));
      expect(ok.status).toBe(200);
      const etag = ok.headers.get("etag")!;
      expect(etag).toBeTruthy();
      state.fail = true;
      const res = await route.GET(req(path, { "if-none-match": etag, "if-modified-since": new Date().toUTCString() }));
      expect(res.status).toBe(503);
      state.fail = false;
      expect((await route.GET(req(path, { "if-none-match": etag }))).status).toBe(304);
    });
  }

  it("an empty list that was read is still a normal answer", async () => {
    expect((await feed.GET(req("/status/feed.xml"))).headers.get("content-type")).toContain("atom+xml");
    expect((await ics.GET(req("/status/maintenance.ics"))).headers.get("content-type")).toContain("text/calendar");
  });
});
