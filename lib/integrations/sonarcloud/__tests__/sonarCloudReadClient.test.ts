import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { SonarCloudReadClient, parseSonarGate, summarizeSonarGate } from "../sonarCloudReadClient";

describe("SonarCloud", () => {
  it("maps quality gate statuses to monitor counts", () => {
    expect(summarizeSonarGate({ status: "ERROR", failedConditions: [] })).toEqual({ alerting: 1, warning: 0, ok: 0, noData: 0 });
    expect(summarizeSonarGate({ status: "WARN", failedConditions: [] })).toEqual({ alerting: 0, warning: 1, ok: 0, noData: 0 });
    expect(summarizeSonarGate({ status: "OK", failedConditions: [] })).toEqual({ alerting: 0, warning: 0, ok: 1, noData: 0 });
    expect(summarizeSonarGate({ status: "NONE", failedConditions: [] })).toEqual({ alerting: 0, warning: 0, ok: 0, noData: 1 });
  });
  it("keeps only safe failed metric names", () => {
    const g = parseSonarGate({ projectStatus: { status: "ERROR", conditions: [{ status: "ERROR", metricKey: "new_coverage" }, { status: "OK", metricKey: "new_bugs" }, { status: "ERROR", metricKey: "<script>" }] } });
    expect(g).toEqual({ status: "ERROR", failedConditions: ["new_coverage"] });
  });
  it("reads a public project with no token and sends no authorization header", async () => {
    const fetch = vi.fn(async () => Response.json({ projectStatus: { status: "OK", conditions: [] } }));
    vi.stubGlobal("fetch", fetch);
    await new SonarCloudReadClient("acme_web", null).qualityGate();
    const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://sonarcloud.io/api/qualitygates/project_status?projectKey=acme_web");
    expect(new Headers(init.headers).has("authorization")).toBe(false);
    vi.unstubAllGlobals();
  });
  it("sends a bearer token and optional branch to the fixed host", async () => {
    const fetch = vi.fn(async () => Response.json({ projectStatus: { status: "OK", conditions: [] } }));
    vi.stubGlobal("fetch", fetch);
    await new SonarCloudReadClient("acme_web", "t".repeat(40), "main").qualityGate();
    const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://sonarcloud.io/api/qualitygates/project_status?projectKey=acme_web&branch=main");
    expect(init.method).toBe("GET");
    expect(init.headers).toMatchObject({ authorization: `Bearer ${"t".repeat(40)}` });
    vi.unstubAllGlobals();
  });
  it("refuses bad input and responses", () => {
    expect(() => new SonarCloudReadClient("bad key", "t".repeat(40))).toThrow("sonarcloud_project_invalid");
    expect(() => new SonarCloudReadClient("k", "short")).toThrow("sonarcloud_token_invalid");
    expect(() => new SonarCloudReadClient("k", "t".repeat(40), "a b")).toThrow("sonarcloud_branch_invalid");
    expect(() => parseSonarGate({ projectStatus: { status: "WEIRD" } })).toThrow("sonarcloud_response_invalid");
  });
});
