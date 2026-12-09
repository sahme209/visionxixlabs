import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ fail: false }));

vi.mock("@/lib/db", () => ({
  prisma: {
    statusSample: { findMany: vi.fn(async () => { if (state.fail) throw new Error("db down"); return []; }) },
    statusIncident: { findMany: vi.fn(async () => { if (state.fail) throw new Error("db down"); return []; }) },
  },
}));
vi.mock("@/lib/status/publicStatusBuilder", () => ({
  buildPublicStatus: vi.fn(async () => {
    if (state.fail) throw new Error("db down");
    return { generatedAt: new Date().toISOString(), overall: "operational", components: [{ id: "billing_plane", label: "Billing", detail: "ok", verdict: "operational" }] };
  }),
}));

const badge = await import("@/app/status/badge.svg/route");
const uptime = await import("@/app/status/uptime.svg/route");
const req = (path: string, headers: Record<string, string> = {}) => new Request(`https://visionxixlabs.com${path}`, { headers });

describe("status badges drawn from a failed read are never kept", () => {
  beforeEach(() => { state.fail = false; });

  for (const [name, route, path] of [["status badge", badge, "/status/badge.svg"], ["uptime badge", uptime, "/status/uptime.svg"]] as const) {
    it(`${name}: unknown, no-store, no ETag, never 304`, async () => {
      const ok = await route.GET(req(path));
      const etag = ok.headers.get("etag")!;
      expect(etag).toBeTruthy();
      expect(ok.headers.get("cache-control")).toMatch(/public/);
      state.fail = true;
      const res = await route.GET(req(path, { "if-none-match": etag }));
      expect(res.status).toBe(200);
      expect(res.headers.get("content-type")).toContain("image/svg+xml");
      expect(res.headers.get("cache-control")).toBe("no-store");
      expect(res.headers.get("etag")).toBeNull();
      const svg = await res.text();
      expect(svg).toContain("unknown");
      expect(svg).not.toContain("no data");
    });
  }

  it("a component id still answers its own badge, not a 404, while the read fails", async () => {
    state.fail = true;
    expect((await badge.GET(req("/status/badge.svg?component=billing_plane"))).status).toBe(200);
    expect((await uptime.GET(req("/status/uptime.svg?component=billing_plane"))).status).toBe(200);
    expect((await badge.GET(req("/status/badge.svg?component=nope"))).status).toBe(404);
  });

  it("a read history with no checks still says no data and is cacheable", async () => {
    const res = await uptime.GET(req("/status/uptime.svg"));
    expect(await res.text()).toContain("no data");
    expect(res.headers.get("etag")).toBeTruthy();
  });
});
