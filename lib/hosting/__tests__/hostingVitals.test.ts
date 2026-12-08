import { describe, expect, it } from "vitest";
import { formatVital, hostAllowed, normalizePath, p75, parseBeacon, rating, speedSnippet, summarizeVitals, type VitalSample } from "../hostingVitals";

describe("rating and p75", () => {
  it("uses Google's thresholds and needs 5 measurements", () => {
    expect([rating("LCP", 2500), rating("LCP", 2501), rating("LCP", 4001)]).toEqual(["good", "needs_improvement", "poor"]);
    expect(rating("CLS", 0.1)).toBe("good");
    expect(p75([1, 2, 3, 4])).toBeNull();
    expect(p75([5, 1, 4, 2, 3, 6, 7, 8])).toBe(6);
  });
  it("formats values", () => {
    expect([formatVital("LCP", 850), formatVital("LCP", 2340), formatVital("LCP", 12_400), formatVital("CLS", 0.123)]).toEqual(["850 ms", "2.3 s", "12 s", "0.12"]);
  });
});

describe("normalizePath", () => {
  it("keeps the route, drops queries and folds ids", () => {
    expect(normalizePath("/orders/12345?tab=items#x")).toBe("/orders/:id");
    expect(normalizePath("/u/3f2504e0-4f89-11d3-9a0c-0305e82c3301/settings")).toBe("/u/:id/settings");
    expect(normalizePath("/blog/hello-world")).toBe("/blog/hello-world");
    expect(normalizePath("/")).toBe("/");
    expect(normalizePath("//evil.example/x")).toBeNull();
    expect(normalizePath("https://x")).toBeNull();
    expect(normalizePath(42)).toBeNull();
  });
});

describe("parseBeacon", () => {
  it("accepts plausible numbers and drops the rest", () => {
    const b = parseBeacon(JSON.stringify({ a: "app_1", p: "/pricing?ref=ad", d: "m", m: { LCP: 2100.4, CLS: 0.04567, INP: -3, TTFB: 9e9, junk: 1 } }));
    expect(b).toEqual({ appId: "app_1", path: "/pricing", device: "mobile", metrics: [{ name: "LCP", value: 2100 }, { name: "CLS", value: 0.046 }] });
    expect(parseBeacon("{}")).toBeNull();
    expect(parseBeacon(JSON.stringify({ a: "app_1", p: "/", m: { INP: -1 } }))).toBeNull();
    expect(parseBeacon("x".repeat(5000))).toBeNull();
  });
});

describe("hostAllowed", () => {
  it("matches the app's own hosts only", () => {
    expect(hostAllowed("WWW.Acme.com:443", ["www.acme.com"])).toBe(true);
    expect(hostAllowed("evil.com", ["www.acme.com"])).toBe(false);
    expect(hostAllowed(null, ["www.acme.com"])).toBe(false);
  });
});

describe("summarizeVitals", () => {
  const mk = (path: string, metric: string, values: number[], device = "desktop"): VitalSample[] => values.map((value) => ({ path, metric, value, device }));
  it("names the metric that most needs work and ranks the slowest pages first", () => {
    const s = summarizeVitals([
      ...mk("/", "LCP", [1200, 1300, 1400, 1500, 1600]),
      ...mk("/checkout", "LCP", [3000, 3500, 4200, 4500, 5000], "mobile"),
      ...mk("/", "INP", [80, 90, 100, 110, 120]),
      ...mk("/", "CLS", [0, 0, 0.01, 0.02, 0.05]),
    ]);
    expect(s.visits).toBe(10);
    expect(s.metrics.find((m) => m.name === "LCP")).toMatchObject({ p75: 4200, rating: "poor", count: 10, goodShare: 0.5 });
    expect(s.headline).toBe("LCP is poor: 3 in 4 visits see 4.2 s or better (good is 2.5 s or less).");
    expect(s.paths.map((p) => [p.path, p.worst])).toEqual([["/checkout", "poor"], ["/", "good"]]);
    expect(s.byDevice.mobile).toEqual({ visits: 5, lcp: 4500, rating: "poor" });
  });
  it("says when all is well or there aren't enough visits", () => {
    expect(summarizeVitals(mk("/", "LCP", [900, 1000, 1100, 1200, 1300])).headline).toBe("3 in 4 visits get a good experience on LCP.");
    expect(summarizeVitals(mk("/", "LCP", [900])).headline).toBe("Not enough visits yet: 1 measured, 5 needed for a reliable number.");
    expect(summarizeVitals([]).headline).toMatch(/^No visits measured yet/);
  });
  it("builds the script tag", () => {
    expect(speedSnippet("https://visionxixlabs.com", "app_1")).toBe('<script defer src="https://visionxixlabs.com/v19/speed.js" data-app="app_1"></script>');
  });
});
