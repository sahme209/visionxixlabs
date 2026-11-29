import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { DynatraceReadClient, parseProblems, summarizeProblems, validateDynatraceEnvironmentUrl } from "../dynatraceReadClient";

describe("Dynatrace problems", () => {
  it("reads open problems and counts them as alerting", () => {
    const p = parseProblems({ totalCount: 3, problems: [
      { problemId: "-123_456V2", displayId: "P-2611", title: "Response time degradation", severityLevel: "PERFORMANCE", impactLevel: "SERVICES", status: "OPEN" },
      { problemId: "-9_9V2", title: "Closed one", status: "CLOSED" },
      { problemId: "bad id!", title: "x", status: "OPEN" },
    ] });
    expect(p).toEqual([{ id: "-123_456V2", displayId: "P-2611", title: "Response time degradation", severity: "PERFORMANCE", impact: "SERVICES" }]);
    expect(summarizeProblems(p)).toEqual({ alerting: 1, warning: 0, ok: 0, noData: 0 });
  });
  it("asks for open problems with an Api-Token header", async () => {
    const fetch = vi.fn(async () => Response.json({ problems: [] }));
    vi.stubGlobal("fetch", fetch);
    await new DynatraceReadClient("https://abc12345.live.dynatrace.com", "dt0c01.ABCDEFGHIJKLMNOPQRSTUVWX").listOpenProblems();
    const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://abc12345.live.dynatrace.com/api/v2/problems?problemSelector=status%28%22open%22%29&pageSize=500');
    expect(init.headers).toMatchObject({ authorization: "Api-Token dt0c01.ABCDEFGHIJKLMNOPQRSTUVWX" });
    vi.unstubAllGlobals();
  });
  it("accepts SaaS and Managed environment URLs only over public https", async () => {
    await expect(validateDynatraceEnvironmentUrl("http://abc.live.dynatrace.com")).rejects.toThrow("dynatrace_https_url_required");
    await expect(validateDynatraceEnvironmentUrl("https://10.1.2.3/e/abc")).rejects.toThrow("dynatrace_private_host_blocked");
    await expect(validateDynatraceEnvironmentUrl("https://dt.example.com/api/v2")).rejects.toThrow("dynatrace_base_url_invalid");
    expect(() => parseProblems({ result: [] })).toThrow("dynatrace_response_invalid");
  });
});
