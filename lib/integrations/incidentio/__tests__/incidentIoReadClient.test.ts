import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { IncidentIoReadClient, parseIncidentIo } from "../incidentIoReadClient";

describe("incident.io", () => {
  it("reads live incidents with name, reference, severity and permalink", () => {
    const r = parseIncidentIo({ incidents: [
      { id: "01HX", name: "Checkout errors", reference: "INC-12", severity: { name: "Major" }, created_at: "2026-11-29T05:00:00Z", permalink: "https://app.incident.io/acme/incidents/12" },
      { id: "bad id!", name: "x" },
      { id: "02HX", name: "Off-site link", permalink: "https://evil.example/x" },
    ] });
    expect(r).toEqual([
      { id: "01HX", name: "Checkout errors", reference: "INC-12", severity: "Major", createdAt: "2026-11-29T05:00:00.000Z", url: "https://app.incident.io/acme/incidents/12" },
      { id: "02HX", name: "Off-site link", reference: null, severity: null, createdAt: null, url: null },
    ]);
  });
  it("asks only for live incidents, with a bearer key", async () => {
    const fetch = vi.fn(async () => Response.json({ incidents: [] }));
    vi.stubGlobal("fetch", fetch);
    await new IncidentIoReadClient("k".repeat(24)).listLiveIncidents();
    expect((fetch.mock.calls[0] as unknown as [string])[0]).toBe("https://api.incident.io/v2/incidents?page_size=250&status_category%5Bone_of%5D=live");
    expect((fetch.mock.calls[0] as unknown as [string, RequestInit])[1].headers).toMatchObject({ authorization: `Bearer ${"k".repeat(24)}` });
    vi.unstubAllGlobals();
  });
  it("refuses bad keys and responses", () => {
    expect(() => new IncidentIoReadClient("short")).toThrow("incidentio_api_key_invalid");
    expect(() => parseIncidentIo({ data: [] })).toThrow("incidentio_response_invalid");
  });
});
