import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { HoneycombReadClient, parseTriggers, summarizeTriggers } from "../honeycombReadClient";

const KEY = "abcdefghijklmnopqrstuvwxyz012345";
describe("Honeycomb triggers", () => {
  it("counts firing triggers as alerting and ignores disabled ones", () => {
    const t = parseTriggers([
      { id: "t1", name: "p99 latency", triggered: true },
      { id: "t2", name: "Error rate", triggered: false },
      { id: "t3", name: "Old", triggered: true, disabled: true },
      { id: "bad id", name: "x" },
    ]);
    expect(t.map((x) => x.id)).toEqual(["t1", "t2", "t3"]);
    expect(summarizeTriggers(t)).toEqual({ alerting: 1, warning: 0, ok: 1, noData: 0 });
    expect(() => parseTriggers({ triggers: [] })).toThrow("honeycomb_response_invalid");
  });
  it("reads one dataset's triggers on the regional host with the team key header", async () => {
    const fetch = vi.fn(async () => Response.json([]));
    vi.stubGlobal("fetch", fetch);
    await new HoneycombReadClient(KEY, "prod-api", "us").listTriggers();
    const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://api.honeycomb.io/1/triggers/prod-api");
    expect(init).toMatchObject({ method: "GET", headers: { "x-honeycomb-team": KEY } });
    vi.unstubAllGlobals();
  });
  it("refuses bad keys and dataset names", () => {
    expect(() => new HoneycombReadClient("short", "prod", "us")).toThrow("honeycomb_api_key_invalid");
    expect(() => new HoneycombReadClient(KEY, "../x", "us")).toThrow("honeycomb_dataset_invalid");
  });
});
