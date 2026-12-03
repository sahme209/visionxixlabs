import { afterEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
afterEach(() => vi.unstubAllGlobals());
const capture = (body: unknown) => { const f = vi.fn(async () => Response.json(body)); vi.stubGlobal("fetch", f); return () => f.mock.calls.map((c) => c as unknown as [string, RequestInit]); };
import { parseSplunkOnCall, SplunkOnCallReadClient } from "../splunkOnCallReadClient";
describe("Splunk On-Call", () => {
  it("counts unacknowledged and acknowledged incidents, never resolved ones", () => {
    const open = parseSplunkOnCall({ incidents: [{ incidentNumber: 101, currentPhase: "UNACKED", entityDisplayName: "API 5xx" }, { incidentNumber: "102", currentPhase: "ACKED" }, { incidentNumber: 103, currentPhase: "RESOLVED" }] });
    expect(open.map((i) => i.number)).toEqual(["101", "102"]);
    expect(() => parseSplunkOnCall([])).toThrow("splunkoncall_response_invalid");
  });
  it("sends the API id and key headers", async () => {
    const calls = capture({ incidents: [] });
    await new SplunkOnCallReadClient("abc12345", "k".repeat(32)).listOpenIncidents();
    expect(calls()[0][0]).toBe("https://api.victorops.com/api-public/v1/incidents");
    expect(calls()[0][1]).toMatchObject({ method: "GET", headers: { "x-vo-api-id": "abc12345", "x-vo-api-key": "k".repeat(32) } });
  });
});
