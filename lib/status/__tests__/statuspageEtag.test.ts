import { beforeEach, describe, expect, it, vi } from "vitest";
import { etagMatches, statuspageEtag } from "@/lib/status/statuspageEtag";

const state = vi.hoisted(() => ({
  generatedAt: "2026-12-08T12:00:00.000Z",
  verdict: "operational" as "operational" | "down",
}));

vi.mock("@/lib/db", () => ({
  prisma: {
    statusIncident: { findMany: vi.fn(async () => []) },
    statusMaintenance: { findMany: vi.fn(async () => []) },
  },
}));
vi.mock("@/lib/status/publicStatusBuilder", () => ({
  buildPublicStatus: vi.fn(async () => ({
    generatedAt: state.generatedAt,
    overall: state.verdict === "down" ? "major_outage" : "operational",
    components: [{ id: "billing_plane", label: "Billing", detail: "ok", verdict: state.verdict }],
  })),
}));

const { statuspageRoute } = await import("@/lib/status/statuspageFeed.server");
const { STATUSPAGE_PATHS, STATUSPAGE_SUMMARY_PATH } = await import("@/lib/status/statuspageFormat");

const get = (ifNoneMatch?: string) =>
  statuspageRoute(STATUSPAGE_SUMMARY_PATH)(
    new Request("https://visionxixlabs.com/status/api/v2/summary.json", ifNoneMatch ? { headers: { "if-none-match": ifNoneMatch } } : {}),
  );

describe("statuspageEtag", () => {
  it("is a quoted strong tag that changes with the body", () => {
    const a = statuspageEtag('{"a":1}');
    expect(a).toMatch(/^"sp2-[A-Za-z0-9_-]{32}"$/);
    expect(statuspageEtag('{"a":1}')).toBe(a);
    expect(statuspageEtag('{"a":2}')).not.toBe(a);
  });

  it("leaves out only the time of the check", () => {
    const t1 = "2026-12-08T12:00:00.000Z";
    const t2 = "2026-12-08T12:01:00.000Z";
    const body = (t: string, s: string) => JSON.stringify({ page: { updated_at: t }, status: s });
    expect(statuspageEtag(body(t1, "ok"), t1)).toBe(statuspageEtag(body(t2, "ok"), t2));
    expect(statuspageEtag(body(t1, "ok"), t1)).not.toBe(statuspageEtag(body(t2, "down"), t2));
  });
});

describe("etagMatches", () => {
  const tag = '"sp2-abc"';
  it("matches the tag, a list containing it, a weak form and *", () => {
    expect(etagMatches(tag, tag)).toBe(true);
    expect(etagMatches(`"x", ${tag}`, tag)).toBe(true);
    expect(etagMatches(`W/${tag}`, tag)).toBe(true);
    expect(etagMatches("*", tag)).toBe(true);
  });
  it("does not match a missing, empty or different tag", () => {
    expect(etagMatches(null, tag)).toBe(false);
    expect(etagMatches("", tag)).toBe(false);
    expect(etagMatches('"sp2-other"', tag)).toBe(false);
    expect(etagMatches("sp2-abc", tag)).toBe(false);
  });
});

describe("statuspageRoute conditional GET", () => {
  beforeEach(() => {
    state.generatedAt = "2026-12-08T12:00:00.000Z";
    state.verdict = "operational";
  });

  it("answers 200 with JSON, an ETag and the existing CORS and cache headers", async () => {
    const res = await get();
    expect(res.status).toBe(200);
    expect(res.headers.get("etag")).toMatch(/^"sp2-/);
    expect(res.headers.get("content-type")).toContain("application/json");
    expect(res.headers.get("cache-control")).toBe("public, max-age=60");
    expect(res.headers.get("access-control-allow-origin")).toBe("*");
    expect(res.headers.get("access-control-expose-headers")).toBe("etag, link");
    const body = await res.json();
    expect(body.page.updated_at).toBe("2026-12-08T12:00:00.000Z");
  });

  it("answers 304 with no body when nothing but the check time changed", async () => {
    const etag = (await get()).headers.get("etag")!;
    state.generatedAt = "2026-12-08T12:01:00.000Z";
    const res = await get(etag);
    expect(res.status).toBe(304);
    expect(res.headers.get("etag")).toBe(etag);
    expect(res.headers.get("access-control-allow-origin")).toBe("*");
    expect(await res.text()).toBe("");
  });

  it("answers 200 with the new feed once a status changes", async () => {
    const etag = (await get()).headers.get("etag")!;
    state.verdict = "down";
    const res = await get(etag);
    expect(res.status).toBe(200);
    expect(res.headers.get("etag")).not.toBe(etag);
    expect((await res.json()).components[0].status).toBe("major_outage");
  });

  it("serves a tag on every endpoint and answers 304 to it", async () => {
    for (const p of STATUSPAGE_PATHS) {
      const url = `https://visionxixlabs.com${p}`;
      const etag = (await statuspageRoute(p)(new Request(url))).headers.get("etag")!;
      expect(etag).toMatch(/^"sp2-/);
      const again = await statuspageRoute(p)(new Request(url, { headers: { "if-none-match": etag } }));
      expect(again.status).toBe(304);
    }
  });
});
