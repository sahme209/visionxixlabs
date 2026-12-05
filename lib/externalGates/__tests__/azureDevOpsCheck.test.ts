import { describe, expect, it } from "vitest";
import { apiKeyAuthorization, azureCompletionRequest, azureExternalKey, gateResultFor, parseAzureCheckHeaders, parseAzurePlanUrl, retryDelayMs } from "../azureDevOpsCheck";

const G = (n: number) => `${String(n).repeat(8)}-1111-2222-3333-444455556666`;
const headers = (over: Record<string, string | null> = {}) => {
  const h: Record<string, string | null> = { planurl: "https://dev.azure.com/contoso/", projectid: G(1), hubname: "build", planid: G(2), jobid: G(3), timelineid: G(4), taskinstanceid: G(5), authtoken: "eyJ0eXAiOiJKV1Qi.job-token-value", buildid: "4821", ...over };
  return (name: string) => h[name.toLowerCase()] ?? null;
};

describe("Azure DevOps plan URL", () => {
  it("accepts only Azure DevOps hosts", () => {
    expect(parseAzurePlanUrl("https://dev.azure.com/contoso/")).toEqual({ planUrl: "https://dev.azure.com/contoso/", organization: "contoso" });
    expect(parseAzurePlanUrl("https://dev.azure.com/contoso")).toEqual({ planUrl: "https://dev.azure.com/contoso/", organization: "contoso" });
    expect(parseAzurePlanUrl("https://contoso.visualstudio.com/")).toEqual({ planUrl: "https://contoso.visualstudio.com/", organization: "contoso" });
    for (const bad of ["http://dev.azure.com/contoso/", "https://evil.example/contoso/", "https://dev.azure.com.evil.example/contoso/", "https://dev.azure.com/contoso/extra/", "https://user:pw@dev.azure.com/contoso/", "https://dev.azure.com:8443/contoso/", "https://dev.azure.com/contoso/?x=1", "https://a.b.visualstudio.com/", null, "not a url"]) {
      expect(parseAzurePlanUrl(bad)).toBeNull();
    }
  });
});

describe("Azure DevOps check headers", () => {
  it("reads the callback headers", () => {
    const r = parseAzureCheckHeaders(headers());
    expect(r.ok && r.value).toMatchObject({ organization: "contoso", hubName: "build", buildId: "4821", taskInstanceId: G(5) });
  });
  it("refuses missing ids, a bad hub and an unexpanded token", () => {
    expect(parseAzureCheckHeaders(headers({ planid: null }))).toEqual({ ok: false, error: "missing_plan_headers" });
    expect(parseAzureCheckHeaders(headers({ hubname: "other" }))).toEqual({ ok: false, error: "invalid_hub_name" });
    expect(parseAzureCheckHeaders(headers({ authtoken: "$(system.AccessToken)" }))).toEqual({ ok: false, error: "missing_auth_token" });
    expect(parseAzureCheckHeaders(headers({ planurl: "https://evil.example/" }))).toEqual({ ok: false, error: "invalid_plan_url" });
  });
  it("keys one evaluation by plan and task instance", () => {
    const r = parseAzureCheckHeaders(headers());
    expect(r.ok && azureExternalKey(r.value)).toBe(`${G(2)}:${G(5)}`);
  });
});

describe("completion request", () => {
  it("posts TaskCompleted to the plan's events endpoint with the job token", () => {
    const r = parseAzureCheckHeaders(headers());
    if (!r.ok) throw new Error("parse");
    const { url, init } = azureCompletionRequest(r.value, "failed");
    expect(url).toBe(`https://dev.azure.com/contoso/${G(1)}/_apis/distributedtask/hubs/build/plans/${G(2)}/events?api-version=7.1`);
    expect(init.headers.Authorization).toBe("Bearer eyJ0eXAiOiJKV1Qi.job-token-value");
    expect(JSON.parse(init.body)).toEqual({ name: "TaskCompleted", taskId: G(5), jobId: G(3), result: "failed" });
  });
});

describe("decision mapping", () => {
  it("passes only what may proceed, holds waits and freezes, fails the rest", () => {
    expect(gateResultFor({ status: "approved", mayProceed: true, reason: "approved" })).toBe("succeeded");
    expect(gateResultFor({ status: "approved", mayProceed: true, reason: "allowed_by_policy" })).toBe("succeeded");
    expect(gateResultFor({ status: "pending", mayProceed: false, reason: "awaiting_approval" })).toBe("wait");
    expect(gateResultFor({ status: "approved", mayProceed: false, reason: "deployment_freeze_active" })).toBe("wait");
    expect(gateResultFor({ status: "rejected", mayProceed: false, reason: "rejected" })).toBe("failed");
    expect(gateResultFor({ status: "rejected", mayProceed: false, reason: "denied_by_policy" })).toBe("failed");
    expect(gateResultFor({ status: "expired", mayProceed: false, reason: "expired" })).toBe("failed");
  });
});

describe("API key from a Generic service connection", () => {
  it("takes the Basic password or a Bearer token", () => {
    expect(apiKeyAuthorization(`Basic ${Buffer.from("v19:vxl_live_abc123").toString("base64")}`)).toBe("Bearer vxl_live_abc123");
    expect(apiKeyAuthorization("Bearer vxl_live_abc123")).toBe("Bearer vxl_live_abc123");
    expect(apiKeyAuthorization(`Basic ${Buffer.from("v19:").toString("base64")}`)).toBeNull();
    expect(apiKeyAuthorization("Token x")).toBeNull();
    expect(apiKeyAuthorization(null)).toBeNull();
  });
  it("backs off retries up to 30 minutes", () => {
    expect([1, 2, 3, 6, 20].map((a) => retryDelayMs(a) / 60_000)).toEqual([1, 2, 4, 30, 30]);
  });
});
