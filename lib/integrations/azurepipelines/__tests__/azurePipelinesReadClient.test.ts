import { afterEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
afterEach(() => vi.unstubAllGlobals());
const capture = (body: unknown) => { const f = vi.fn(async () => Response.json(body)); vi.stubGlobal("fetch", f); return () => f.mock.calls.map((c) => c as unknown as [string, RequestInit]); };
import { AzurePipelinesReadClient, parseAzureBuilds } from "../azurePipelinesReadClient";
describe("Azure Pipelines", () => {
  it("keeps the newest build per definition and maps status and result", () => {
    const jobs = parseAzureBuilds({ value: [
      { id: 90, status: "completed", result: "failed", definition: { name: "web-ci" }, finishTime: "2026-12-01T10:00:00Z", _links: { web: { href: "https://dev.azure.com/acme/shop/_build/results?buildId=90" } } },
      { id: 89, status: "completed", result: "succeeded", definition: { name: "web-ci" } },
      { id: 88, status: "inProgress", definition: { name: "api-ci" } },
      { id: 87, status: "completed", result: "partiallySucceeded", definition: { name: "batch" } },
    ] });
    expect(jobs.map((j) => [j.name, j.lastBuild?.result])).toEqual([["web-ci", "FAILURE"], ["api-ci", "IN_PROGRESS"], ["batch", "UNSTABLE"]]);
    expect(jobs[0].url).toBe("https://dev.azure.com/acme/shop/_build/results?buildId=90");
  });
  it("reads builds with a PAT as basic auth and an encoded project", async () => {
    const calls = capture({ value: [] });
    const pat = "p".repeat(52);
    await new AzurePipelinesReadClient("acme", "Online Shop", pat).listJobs();
    expect(calls()[0][0]).toBe("https://dev.azure.com/acme/Online%20Shop/_apis/build/builds?api-version=7.1&queryOrder=queueTimeDescending&%24top=100");
    expect(calls()[0][1]).toMatchObject({ method: "GET", headers: { authorization: `Basic ${Buffer.from(":" + pat).toString("base64")}` } });
    expect(() => new AzurePipelinesReadClient("acme/x", "shop", pat)).toThrow("azure_pipelines_org_invalid");
  });
});
