import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { RootlyReadClient, parseRootly } from "../rootlyReadClient";

const inc = (id: string, attributes: Record<string, unknown>) => ({ id, type: "incidents", attributes: { title: `Incident ${id}`, created_at: "2026-11-29T05:00:00Z", ...attributes } });

describe("Rootly", () => {
  it("counts only incidents that are not resolved, closed or finished", () => {
    const r = parseRootly({ data: [
      inc("a1", { status: "started", severity: { data: { id: "s", type: "severities", attributes: { name: "SEV1", severity: "critical" } } }, url: "https://rootly.com/account/incidents/a1" }),
      inc("a2", { status: "mitigated" }),
      inc("a3", { status: "resolved", resolved_at: "2026-11-29T06:00:00Z" }),
      inc("a4", { status: "started", closed_at: "2026-11-29T06:00:00Z" }),
      inc("a5", { status: "cancelled" }),
    ] });
    expect(r.map((i) => i.id)).toEqual(["a1", "a2"]);
    expect(r[0]).toMatchObject({ severity: "SEV1", url: "https://rootly.com/account/incidents/a1" });
  });
  it("sends the JSON:API accept header with a bearer token", async () => {
    const fetch = vi.fn(async () => Response.json({ data: [] }));
    vi.stubGlobal("fetch", fetch);
    await new RootlyReadClient("t".repeat(24)).listOpenIncidents();
    expect((fetch.mock.calls[0] as unknown as [string, RequestInit])[1].headers).toMatchObject({ authorization: `Bearer ${"t".repeat(24)}`, accept: "application/vnd.api+json" });
    vi.unstubAllGlobals();
  });
  it("refuses bad tokens and responses", () => {
    expect(() => new RootlyReadClient("x")).toThrow("rootly_token_invalid");
    expect(() => parseRootly({ incidents: [] })).toThrow("rootly_response_invalid");
  });
});
