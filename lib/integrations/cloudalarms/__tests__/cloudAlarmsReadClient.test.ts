import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
vi.mock("@/lib/credentials/credentialSigner", () => ({ signDeployToken: vi.fn() }));
vi.mock("@/lib/credentials/deployToken", () => ({ issuerUrl: () => "https://visionxixlabs.com", TOKEN_TTL_SECONDS: 600 }));
import { readAzureMonitorAlerts, readCloudWatchAlarms, signalSubject, summarizeAzureAlerts } from "../cloudAlarmsReadClient";
const now = new Date("2026-12-03T10:00:00Z");
const G = "11111111-2222-3333-4444-555555555555";

describe("keyless cloud alarms", () => {
  it("trades a V19 token for AWS role credentials and counts CloudWatch alarm states", async () => {
    const sign = vi.fn(async (_claims: object) => "v19.jwt");
    const fetchImpl = vi.fn(async () => new Response("<AccessKeyId>AK</AccessKeyId><SecretAccessKey>SK</SecretAccessKey><SessionToken>ST</SessionToken>"));
    const describeAlarms = vi.fn(async () => [{ state: "ALARM" }, { state: "OK" }, { state: "OK" }, { state: "INSUFFICIENT_DATA" }]);
    const r = await readCloudWatchAlarms({ organizationId: "org1", region: "us-east-2", roleArn: "arn:aws:iam::123456789012:role/v19", prefix: "web-", now }, { fetchImpl: fetchImpl as never, sign, describeAlarms });
    expect(r).toEqual({ alerting: 1, warning: 0, ok: 2, noData: 1 });
    expect(sign.mock.calls[0][0]).toMatchObject({ sub: signalSubject("org1", "aws_cloudwatch"), aud: "sts.amazonaws.com", v19_org: "org1" });
    expect((fetchImpl.mock.calls[0] as unknown as [string])[0]).toBe("https://sts.us-east-2.amazonaws.com/");
    expect(describeAlarms).toHaveBeenCalledWith({ region: "us-east-2", prefix: "web-", credentials: { accessKeyId: "AK", secretAccessKey: "SK", sessionToken: "ST" } });
  });
  it("refuses when V19's issuer is not configured or STS refuses", async () => {
    const deps = { fetchImpl: vi.fn(async () => new Response("no", { status: 403 })) as never, sign: async () => null, describeAlarms: vi.fn() };
    await expect(readCloudWatchAlarms({ organizationId: "o", region: "us-east-1", roleArn: "arn:aws:iam::123456789012:role/v19", prefix: null, now }, deps)).rejects.toThrow("cloudwatch_issuer_not_configured");
    await expect(readCloudWatchAlarms({ organizationId: "o", region: "us-east-1", roleArn: "arn:aws:iam::123456789012:role/v19", prefix: null, now }, { ...deps, sign: async () => "t" })).rejects.toThrow("cloudwatch_token_failed:403");
  });
  it("counts fired Azure Monitor alerts by severity and skips closed ones", () => {
    const a = (severity: string, monitorCondition = "Fired", alertState = "New") => ({ properties: { essentials: { severity, monitorCondition, alertState } } });
    expect(summarizeAzureAlerts({ value: [a("Sev0"), a("Sev1", "Fired", "Acknowledged"), a("Sev3"), a("Sev1", "Resolved"), a("Sev0", "Fired", "Closed")] })).toEqual({ alerting: 2, warning: 1, ok: 0, noData: 0 });
  });
  it("uses an Entra federated credential, then reads alerts for one resource group", async () => {
    const sign = vi.fn(async (_claims: object) => "v19.jwt");
    const fetchImpl = vi.fn(async (url: string) => url.startsWith("https://login.microsoftonline.com/") ? Response.json({ access_token: "arm" }) : Response.json({ value: [] }));
    await readAzureMonitorAlerts({ organizationId: "org1", tenantId: G, clientId: G, subscriptionId: G, resourceGroup: "shop-prod", now }, { fetchImpl: fetchImpl as never, sign, describeAlarms: vi.fn() });
    expect(sign.mock.calls[0][0]).toMatchObject({ sub: "org:org1:release-signal:azure_monitor", aud: "api://AzureADTokenExchange" });
    const [url, init] = fetchImpl.mock.calls[1] as unknown as [string, RequestInit];
    expect(url).toBe(`https://management.azure.com/subscriptions/${G}/providers/Microsoft.AlertsManagement/alerts?api-version=2019-05-05-preview&monitorCondition=Fired&pageCount=1000&targetResourceGroup=shop-prod`);
    expect(init).toMatchObject({ method: "GET", headers: { authorization: "Bearer arm" } });
  });
});
