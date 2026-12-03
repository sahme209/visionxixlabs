import { afterEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
afterEach(() => vi.unstubAllGlobals());
const capture = (body: unknown) => { const f = vi.fn(async () => Response.json(body)); vi.stubGlobal("fetch", f); return () => f.mock.calls.map((c) => c as unknown as [string, RequestInit]); };
import { parseSplunkIncidents, SplunkObservabilityReadClient, summarizeSplunkIncidents } from "../splunkObservabilityReadClient";
describe("Splunk Observability Cloud", () => {
  it("counts Critical and Major as alerting and the rest as warning", () => {
    const r = parseSplunkIncidents([{ incidentId: "E1", severity: "Critical", active: true }, { incidentId: "E2", severity: "Minor" }, { incidentId: "E3", severity: "Major", active: false }]);
    expect(summarizeSplunkIncidents(r)).toEqual({ alerting: 1, warning: 1, ok: 0, noData: 0 });
  });
  it("reads the realm's active incidents with X-SF-Token", async () => {
    const calls = capture([]);
    await new SplunkObservabilityReadClient("s".repeat(22), "eu0").listActiveIncidents();
    expect(calls()[0][0]).toBe("https://api.eu0.signalfx.com/v2/incident?includeResolved=false&limit=1000");
    expect(calls()[0][1]).toMatchObject({ headers: { "x-sf-token": "s".repeat(22) } });
    expect(() => new SplunkObservabilityReadClient("s".repeat(22), "evil" as never)).toThrow("splunkobs_realm_invalid");
  });
});
