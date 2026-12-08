import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { StatuspageReadClient, parseStatuspage, summarizeStatuspage } from "../statuspageReadClient";

describe("Statuspage", () => {
  it("counts component states and skips groups", () => {
    const cs = parseStatuspage({ components: [
      { name: "API", status: "operational" }, { name: "Web", status: "major_outage" }, { name: "Git", status: "degraded_performance" },
      { name: "Group", status: "operational", group: true }, { name: "Odd", status: "mystery" } ] });
    expect(cs).toHaveLength(4);
    expect(summarizeStatuspage(cs)).toEqual({ alerting: 1, warning: 1, ok: 1, noData: 1 });
  });
  it("reads only the statuspage.io host for the page slug, without credentials", async () => {
    const fetch = vi.fn(async () => Response.json({ components: [] }));
    vi.stubGlobal("fetch", fetch);
    await new StatuspageReadClient("githubstatus").listComponents();
    const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://githubstatus.statuspage.io/api/v2/components.json");
    expect(init.method).toBe("GET");
    vi.unstubAllGlobals();
  });
  it("refuses hostnames and bad responses", () => {
    expect(() => new StatuspageReadClient("evil.com/x")).toThrow("statuspage_page_invalid");
    expect(() => parseStatuspage({})).toThrow("statuspage_response_invalid");
  });
});
