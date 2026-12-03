import { afterEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
afterEach(() => vi.unstubAllGlobals());
const capture = (body: unknown) => { const f = vi.fn(async () => Response.json(body)); vi.stubGlobal("fetch", f); return () => f.mock.calls.map((c) => c as unknown as [string, RequestInit]); };
const dns = vi.hoisted(() => ({ lookup: vi.fn(async () => [{ address: "8.8.8.8" }]) }));
vi.mock("node:dns/promises", () => dns);
import { ElasticReadClient, parseRules, summarizeRules, validateKibanaUrl } from "../elasticReadClient";
describe("Elastic", () => {
  it("counts enabled rules by execution status", () => {
    const r = parseRules({ data: [
      { id: "r1", name: "Errors", enabled: true, execution_status: { status: "active" } },
      { id: "r2", name: "Latency", enabled: true, execution_status: { status: "warning" } },
      { id: "r3", name: "Broken", enabled: true, execution_status: { status: "error" } },
      { id: "r4", name: "Fine", enabled: true, execution_status: { status: "ok" } },
      { id: "r5", name: "Off", enabled: false, execution_status: { status: "active" } },
    ] });
    expect(summarizeRules(r)).toEqual({ alerting: 1, warning: 1, ok: 1, noData: 1 });
  });
  it("accepts a Kibana origin or space path and blocks private hosts", async () => {
    await expect(validateKibanaUrl("https://kb.example.com/s/prod/")).resolves.toBe("https://kb.example.com/s/prod");
    await expect(validateKibanaUrl("https://kb.example.com/app/x")).rejects.toThrow("elastic_base_url_invalid");
    dns.lookup.mockResolvedValueOnce([{ address: "10.0.0.5" }]);
    await expect(validateKibanaUrl("https://kb.example.com")).rejects.toThrow("elastic_private_host_blocked");
  });
  it("filters by tag and sends the API key", async () => {
    const calls = capture({ data: [] });
    await new ElasticReadClient("https://kb.example.com", "a".repeat(40), "service:web").listRules();
    expect(calls()[0][0]).toBe("https://kb.example.com/api/alerting/rules/_find?per_page=100&filter=alert.attributes.tags%3A%22service%3Aweb%22");
    expect(calls()[0][1]).toMatchObject({ headers: { authorization: `ApiKey ${"a".repeat(40)}` } });
    expect(() => new ElasticReadClient("https://kb.example.com", "a".repeat(40), 'x" or 1')).toThrow("elastic_tag_invalid");
  });
});
