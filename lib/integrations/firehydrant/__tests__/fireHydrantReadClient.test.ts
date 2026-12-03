import { afterEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
afterEach(() => vi.unstubAllGlobals());
const capture = (body: unknown) => { const f = vi.fn(async () => Response.json(body)); vi.stubGlobal("fetch", f); return () => f.mock.calls.map((c) => c as unknown as [string, RequestInit]); };
import { FireHydrantReadClient, parseFireHydrant } from "../fireHydrantReadClient";
describe("FireHydrant", () => {
  it("skips incidents at a finished milestone and unsafe links", () => {
    const r = parseFireHydrant({ data: [
      { id: "a1b2", name: "Checkout down", current_milestone: "mitigated", severity: "SEV1", incident_url: "https://app.firehydrant.io/incidents/a1b2" },
      { id: "c3d4", name: "Old", current_milestone: "resolved" },
      { id: "e5f6", name: "Phish", incident_url: "https://evil.example/" },
    ] });
    expect(r.map((i) => [i.id, i.url])).toEqual([["a1b2", "https://app.firehydrant.io/incidents/a1b2"], ["e5f6", null]]);
  });
  it("reads active incidents with a bearer token", async () => {
    const calls = capture({ data: [] });
    await new FireHydrantReadClient("fhb-" + "x".repeat(30)).listActiveIncidents();
    expect(calls()[0][0]).toBe("https://api.firehydrant.io/v1/incidents?active=true&per_page=100");
  });
});
