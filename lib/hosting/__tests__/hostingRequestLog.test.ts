import { describe, expect, it } from "vitest";
import { coverageSentence, parseRequestFilters, searchTerms } from "@/lib/hosting/hostingRequestLog";

describe("parseRequestFilters", () => {
  it("falls back to safe defaults", () => {
    expect(parseRequestFilters(new URLSearchParams("range=9y&status=weird&environment=../x&before=abc"))).toEqual({ range: "24h", status: "all", environment: "all", find: "", before: null });
    expect(parseRequestFilters(new URLSearchParams("range=1h&status=5xx&environment=previews&find=%2Fapi%20%00x&before=1765180800000_123"))).toEqual({ range: "1h", status: "5xx", environment: "previews", find: "/api x", before: { at: 1765180800000, id: BigInt(123) } });
    expect(parseRequestFilters(new URLSearchParams("before=123")).before).toBeNull();
  });
});

describe("searchTerms", () => {
  it("reads statuses, classes, methods and path text", () => {
    expect(searchTerms("502")).toMatchObject({ status: 502, path: null });
    expect(searchTerms("5xx post /api/orders")).toEqual({ status: null, statusClass: 5, method: "POST", path: "/api/orders" });
    expect(searchTerms("")).toEqual({ status: null, statusClass: null, method: null, path: null });
  });
});

describe("coverageSentence", () => {
  const k = (error = 0, client = 0, slow = 0, sample = 0) => ({ error, client, slow, sample });
  it("says when every error is there and when only some are", () => {
    expect(coverageSentence(k(12, 3, 2, 40), { requests: 9000, status5xx: 12, status4xx: 3 }, "last 24 hours"))
      .toBe("Holds all 12 server errors, all 3 client errors, 2 slow requests, plus a sample of 40 other requests out of 9,000 served in the last 24 hours.");
    expect(coverageSentence(k(30, 0, 0, 10), { requests: 100, status5xx: 52, status4xx: 0 }, "last hour"))
      .toBe("Holds 30 of 52 server errors (at most 30 a minute are kept), plus a sample of 10 other requests out of 100 served in the last hour.");
    expect(coverageSentence(k(0, 0, 0, 5), { requests: 50, status5xx: 0, status4xx: 0 }, "last hour")).toBe("Holds no server errors, plus a sample of 5 other requests out of 50 served in the last hour.");
  });
  it("is honest when nothing was logged", () => {
    expect(coverageSentence(k(), { requests: 0, status5xx: 0, status4xx: 0 }, "last hour")).toBe("No requests in the last hour.");
    expect(coverageSentence(k(), { requests: 10, status5xx: 0, status4xx: 0 }, "last hour")).toMatch(/agent 0\.9\.0/);
  });
});

describe("coverageSentence when totals trail the log", () => {
  it("never says no server errors while it holds some", () => {
    const s = coverageSentence({ error: 4, client: 2, slow: 0, sample: 10 }, { requests: 500, status5xx: 0, status4xx: 0 }, "last hour");
    expect(s).toContain("all 4 server errors");
    expect(s).toContain("all 2 client errors");
    expect(s).not.toContain("no server errors");
  });
  it("lists held errors when traffic totals can't be read", () => {
    expect(coverageSentence({ error: 3, client: 0, slow: 0, sample: 0 }, null, "last hour")).toContain("all 3 server errors");
  });
});
