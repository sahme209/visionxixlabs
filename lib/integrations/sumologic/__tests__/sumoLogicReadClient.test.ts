import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { SumoLogicReadClient, parseSumoMonitors, summarizeSumoMonitors } from "../sumoLogicReadClient";

const row = (id: string, status: string[], extra: Record<string, unknown> = {}) => ({ item: { id, name: `Monitor ${id}`, contentType: "Monitor", status, ...extra }, path: "/Monitor" });
describe("Sumo Logic", () => {
  it("takes the worst status of each monitor and skips folders and disabled monitors", () => {
    const ms = parseSumoMonitors([row("A1", ["Critical", "Warning"]), row("B2", ["Warning"]), row("C3", ["Normal"]), row("D4", ["MissingData"]), row("E5", []),
      row("F6", ["Critical"], { isDisabled: true }), { item: { id: "G7", name: "Folder", contentType: "Folder" } }]);
    expect(ms.map((m) => [m.id, m.status])).toEqual([["A1", "Critical"], ["B2", "Warning"], ["C3", "Normal"], ["D4", "MissingData"], ["E5", "MissingData"]]);
    expect(summarizeSumoMonitors(ms)).toEqual({ alerting: 1, warning: 1, ok: 1, noData: 2 });
  });
  it("uses the deployment's fixed host and basic auth", async () => {
    const fetch = vi.fn(async () => Response.json([]));
    vi.stubGlobal("fetch", fetch);
    await new SumoLogicReadClient("eu", "suABCDEF12", "k".repeat(40), "checkout").listMonitors();
    const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    const u = new URL(url);
    expect(u.origin + u.pathname).toBe("https://api.eu.sumologic.com/api/v1/monitors/search");
    expect(u.searchParams.get("query")).toBe("name:*checkout*");
    expect(init.headers).toMatchObject({ authorization: `Basic ${Buffer.from(`suABCDEF12:${"k".repeat(40)}`).toString("base64")}` });
    vi.unstubAllGlobals();
  });
  it("refuses bad input and responses", () => {
    expect(() => new SumoLogicReadClient("mars", "suABCDEF12", "k".repeat(40), "x")).toThrow("sumologic_deployment_invalid");
    expect(() => new SumoLogicReadClient("us1", "bad id!", "k".repeat(40), "x")).toThrow("sumologic_credentials_invalid");
    expect(() => new SumoLogicReadClient("us1", "suABCDEF12", "k".repeat(40), "a*b")).toThrow("sumologic_filter_invalid");
    expect(() => parseSumoMonitors({})).toThrow("sumologic_response_invalid");
  });
});
