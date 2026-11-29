import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { NewRelicReadClient, parseViolations, summarizeViolations } from "../newRelicReadClient";

const KEY = ["NRAK", "A".repeat(27)].join("-"); // synthetic, built at runtime so it never looks like a real key
describe("New Relic violations", () => {
  it("reads open violations and counts them as alerting", () => {
    const v = parseViolations({ violations: [
      { id: 123, label: "High error rate on checkout", priority: "Critical", policy_name: "Checkout" },
      { id: 124, label: "Closed", closed_at: 1700000000000 },
      { id: "bad id!", label: "x" },
    ] });
    expect(v).toEqual([{ id: "123", label: "High error rate on checkout", priority: "Critical", policy: "Checkout" }]);
    expect(summarizeViolations(v)).toEqual({ alerting: 1, warning: 0, ok: 0, noData: 0 });
    expect(() => parseViolations({ data: [] })).toThrow("newrelic_response_invalid");
  });
  it("asks only for open violations on the regional host with the API key header", async () => {
    const fetch = vi.fn(async () => Response.json({ violations: [] }));
    vi.stubGlobal("fetch", fetch);
    await new NewRelicReadClient(KEY, "eu").listOpenViolations();
    const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://api.eu.newrelic.com/v2/alerts_violations.json?only_open=true");
    expect(init).toMatchObject({ method: "GET", headers: { "api-key": KEY } });
    vi.unstubAllGlobals();
  });
  it("refuses keys that are not User API keys", () => {
    expect(() => new NewRelicReadClient("abc", "us")).toThrow("newrelic_api_key_invalid");
  });
});
