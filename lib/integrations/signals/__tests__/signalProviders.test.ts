import { afterEach, describe, expect, it, vi } from "vitest";
const dns = vi.hoisted(() => ({ lookup: vi.fn(async () => [{ address: "8.8.8.8" }]) }));
vi.mock("node:dns/promises", () => dns);
vi.mock("server-only", () => ({}));
import { isSignalProvider, publicSignalError, SIGNAL_DESCRIPTORS, SIGNAL_PROVIDERS } from "../signalProviders";
afterEach(() => vi.unstubAllGlobals());

const ctx = { organizationId: "org1", now: new Date("2026-12-03T00:00:00Z") };
describe("signal providers", () => {
  it("is a closed set with a descriptor each", () => {
    expect(SIGNAL_PROVIDERS).toEqual(["argo_cd", "flux", "pagerduty", "opsgenie", "sentry", "datadog", "launchdarkly", "unleash", "jenkins", "prometheus", "incidentio", "rootly", "dynatrace", "newrelic", "honeycomb", "splunk_observability", "checkly", "elastic", "aws_cloudwatch", "azure_monitor", "splunk_oncall", "firehydrant", "grafana_oncall", "circleci", "buildkite", "azure_pipelines", "sonarcloud", "rollbar", "statuspage", "terraform_cloud", "bugsnag", "sumologic"]);
    expect(isSignalProvider("sentry")).toBe(true);
    expect(isSignalProvider("__proto__")).toBe(false);
    for (const p of SIGNAL_PROVIDERS) expect(SIGNAL_DESCRIPTORS[p].label).toBeTruthy();
  });
  it("separates non-secret settings from the secret and requires credentials", async () => {
    expect(await SIGNAL_DESCRIPTORS.datadog.parse({ site: "datadoghq.eu", tag: "service:checkout", apiKey: "a".repeat(32), appKey: "b".repeat(40) })).toEqual({ settings: { site: "datadoghq.eu", tag: "service:checkout" }, secret: { apiKey: "a".repeat(32), appKey: "b".repeat(40) } });
    expect(await SIGNAL_DESCRIPTORS.argo_cd.parse({ baseUrl: "https://argocd.example.com", project: "team-a", token: "t" })).toEqual({ settings: { baseUrl: "https://argocd.example.com", project: "team-a" }, secret: { token: "t" } });
    await expect(SIGNAL_DESCRIPTORS.pagerduty.parse({})).rejects.toThrow("credentials_required");
    await expect(SIGNAL_DESCRIPTORS.datadog.parse({ site: "evil.example", tag: "x", apiKey: "a", appKey: "b" })).rejects.toThrow("datadog_site_invalid");
  });
  it("probes with one bounded read", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ incidents: [{ id: "PINC01", title: "x", status: "triggered" }] })));
    expect(await SIGNAL_DESCRIPTORS.pagerduty.probe({ region: "us" }, { token: "t" }, ctx)).toBe(1);
  });
  it("keeps no secret for keyless cloud alarms and validates their identifiers", async () => {
    expect(await SIGNAL_DESCRIPTORS.aws_cloudwatch.parse({ region: "us-east-2", roleArn: "arn:aws:iam::123456789012:role/v19-alarms", prefix: "checkout-" })).toEqual({ settings: { region: "us-east-2", roleArn: "arn:aws:iam::123456789012:role/v19-alarms", prefix: "checkout-" }, secret: {} });
    await expect(SIGNAL_DESCRIPTORS.aws_cloudwatch.parse({ region: "mars-1", roleArn: "arn:aws:iam::123456789012:role/x" })).rejects.toThrow("cloudwatch_region_invalid");
    await expect(SIGNAL_DESCRIPTORS.aws_cloudwatch.parse({ region: "us-east-1", roleArn: "arn:aws:iam::1:user/x" })).rejects.toThrow("cloudwatch_role_invalid");
    const g = "11111111-2222-3333-4444-555555555555";
    expect(await SIGNAL_DESCRIPTORS.azure_monitor.parse({ tenantId: g, clientId: g, subscriptionId: g.toUpperCase() })).toEqual({ settings: { tenantId: g, clientId: g, subscriptionId: g }, secret: {} });
    await expect(SIGNAL_DESCRIPTORS.azure_monitor.parse({ tenantId: "x", clientId: g, subscriptionId: g })).rejects.toThrow("azuremonitor_tenant_invalid");
  });
  it("parses the new API-key providers into settings and secrets", async () => {
    expect(await SIGNAL_DESCRIPTORS.splunk_observability.parse({ realm: "eu0", token: "t".repeat(22) })).toEqual({ settings: { realm: "eu0" }, secret: { token: "t".repeat(22) } });
    await expect(SIGNAL_DESCRIPTORS.splunk_observability.parse({ realm: "zz9", token: "t" })).rejects.toThrow("splunkobs_realm_invalid");
    expect(await SIGNAL_DESCRIPTORS.circleci.parse({ project: "gh/acme/web", token: "t" })).toEqual({ settings: { project: "gh/acme/web", branch: "main" }, secret: { token: "t" } });
    expect(await SIGNAL_DESCRIPTORS.elastic.parse({ baseUrl: "https://acme.kb.us-east-1.aws.elastic.cloud", apiKey: "k", tag: "" })).toEqual({ settings: { baseUrl: "https://acme.kb.us-east-1.aws.elastic.cloud" }, secret: { apiKey: "k" } });
    await expect(SIGNAL_DESCRIPTORS.elastic.parse({ baseUrl: "http://kibana.example.com", apiKey: "k" })).rejects.toThrow("elastic_https_url_required");
    await expect(SIGNAL_DESCRIPTORS.firehydrant.parse({})).rejects.toThrow("credentials_required");
  });
  it("only returns safe error codes", () => {
    expect(publicSignalError("sentry", new Error("sentry_api_failed:401"))).toBe("sentry_api_failed");
    expect(publicSignalError("sentry", new Error("some provider text <html>"))).toBe("sentry_connection_failed");
    expect(publicSignalError("argo_cd", new Error("argocd_private_host_blocked"))).toBe("argocd_private_host_blocked");
    expect(publicSignalError("flux", new Error("credentials_required"))).toBe("credentials_required");
    expect(publicSignalError("aws_cloudwatch", new Error("cloudwatch_api_failed:403"))).toBe("cloudwatch_api_failed");
    expect(publicSignalError("azure_pipelines", new Error("azure_pipelines_token_invalid"))).toBe("azure_pipelines_token_invalid");
  });
});
