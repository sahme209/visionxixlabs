import "server-only";

import { randomUUID } from "node:crypto";
import { CloudWatchClient, DescribeAlarmsCommand } from "@aws-sdk/client-cloudwatch";
import { AWS_REQUEST_TIMEOUTS } from "@/lib/aws/awsRequestTimeouts";
import { signDeployToken } from "@/lib/credentials/credentialSigner";
import { issuerUrl, TOKEN_TTL_SECONDS } from "@/lib/credentials/deployToken";
import { boundedText, isRecord } from "../readOnlyHttp";

/**
 * Cloud-native alarm states with NO stored secret: Amazon CloudWatch alarms and Azure Monitor alerts,
 * counted in release verification. Each read signs a fresh ten-minute V19 token for the subject
 * org:<workspace>:release-signal:<provider>, trades it with the customer's cloud (AWS STS
 * AssumeRoleWithWebIdentity, or a Microsoft Entra federated credential) for short-lived read credentials,
 * reads once and keeps nothing. Never changes alarms, alerts or rules. Live acceptance is pending.
 */
export type CloudAlarmProvider = "aws_cloudwatch" | "azure_monitor";
export type MonitorCounts = { alerting: number; warning: number; ok: number; noData: number };
export const signalSubject = (organizationId: string, provider: CloudAlarmProvider) => `org:${organizationId}:release-signal:${provider}`;

export const AWS_REGION = /^(us|eu|ap|ca|sa|me|af|il|mx)(-gov)?-[a-z]+-\d$/;
export const AWS_ROLE_ARN = /^arn:aws(-us-gov)?:iam::\d{12}:role\/[\w+=,.@/-]{1,512}$/;
export const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const validAlarmPrefix = (v: string) => /^[A-Za-z0-9 ._:/#-]{1,255}$/.test(v);
export const validResourceGroup = (v: string) => /^[A-Za-z0-9._()-]{1,90}$/.test(v) && !v.endsWith(".");

export interface CloudAlarmDeps {
  fetchImpl: typeof fetch;
  sign: (claims: object) => Promise<string | null>;
  describeAlarms: (input: { region: string; prefix: string | null; credentials: { accessKeyId: string; secretAccessKey: string; sessionToken: string } }) => Promise<Array<{ state: string }>>;
}
export const defaultCloudAlarmDeps: CloudAlarmDeps = {
  fetchImpl: fetch,
  sign: signDeployToken,
  describeAlarms: async ({ region, prefix, credentials }) => {
    const client = new CloudWatchClient({ ...AWS_REQUEST_TIMEOUTS, region, credentials, maxAttempts: 1 });
    const out = await client.send(new DescribeAlarmsCommand({ ...(prefix ? { AlarmNamePrefix: prefix } : {}), AlarmTypes: ["MetricAlarm", "CompositeAlarm"], MaxRecords: 100 }), { abortSignal: AbortSignal.timeout(15_000) });
    return [...(out.MetricAlarms ?? []), ...(out.CompositeAlarms ?? [])].map((a) => ({ state: a.StateValue ?? "INSUFFICIENT_DATA" }));
  },
};

async function post(fetchImpl: typeof fetch, url: string, body: string, contentType: string, prefix: string): Promise<string> {
  const res = await fetchImpl(url, { method: "POST", redirect: "error", headers: { "Content-Type": contentType }, body, signal: AbortSignal.timeout(15_000) });
  if (!res.ok) throw new Error(`${prefix}_token_failed:${res.status}`);
  return (await res.text()).slice(0, 200_000);
}

async function federatedToken(deps: CloudAlarmDeps, organizationId: string, provider: CloudAlarmProvider, audience: string, now: Date): Promise<string> {
  const iat = Math.floor(now.getTime() / 1000);
  const claims = { iss: issuerUrl(), sub: signalSubject(organizationId, provider), aud: audience, iat, nbf: iat - 5, exp: iat + TOKEN_TTL_SECONDS, jti: randomUUID(), v19_org: organizationId, release_signal: provider };
  const token = await deps.sign(claims).catch(() => null);
  if (!token) throw new Error(`${provider === "aws_cloudwatch" ? "cloudwatch" : "azuremonitor"}_issuer_not_configured`);
  return token;
}

export const summarizeCloudWatch = (alarms: ReadonlyArray<{ state: string }>): MonitorCounts => ({
  alerting: alarms.filter((a) => a.state === "ALARM").length, warning: 0,
  ok: alarms.filter((a) => a.state === "OK").length, noData: alarms.filter((a) => a.state !== "ALARM" && a.state !== "OK").length,
});

export async function readCloudWatchAlarms(input: { organizationId: string; region: string; roleArn: string; prefix: string | null; now: Date }, deps: CloudAlarmDeps = defaultCloudAlarmDeps): Promise<MonitorCounts> {
  if (!AWS_REGION.test(input.region)) throw new Error("cloudwatch_region_invalid");
  if (!AWS_ROLE_ARN.test(input.roleArn)) throw new Error("cloudwatch_role_invalid");
  if (input.prefix !== null && !validAlarmPrefix(input.prefix)) throw new Error("cloudwatch_prefix_invalid");
  const token = await federatedToken(deps, input.organizationId, "aws_cloudwatch", "sts.amazonaws.com", input.now);
  const q = new URLSearchParams({ Action: "AssumeRoleWithWebIdentity", Version: "2011-06-15", RoleArn: input.roleArn, RoleSessionName: "v19-release-signal", WebIdentityToken: token, DurationSeconds: "900" });
  const xml = await post(deps.fetchImpl, `https://sts.${input.region}.amazonaws.com/`, q.toString(), "application/x-www-form-urlencoded", "cloudwatch");
  const pick = (tag: string) => xml.match(new RegExp(`<${tag}>([^<]+)</${tag}>`))?.[1] ?? "";
  const credentials = { accessKeyId: pick("AccessKeyId"), secretAccessKey: pick("SecretAccessKey"), sessionToken: pick("SessionToken") };
  if (!credentials.accessKeyId || !credentials.secretAccessKey || !credentials.sessionToken) throw new Error("cloudwatch_token_unreadable");
  try { return summarizeCloudWatch(await deps.describeAlarms({ region: input.region, prefix: input.prefix, credentials })); }
  catch (err) { const s = (err as { $metadata?: { httpStatusCode?: number } })?.$metadata?.httpStatusCode; throw new Error(s ? `cloudwatch_api_failed:${s}` : "cloudwatch_read_failed"); }
}

/** Azure Monitor alerts that are fired and not closed: Sev0/Sev1 count as alerting, Sev2–Sev4 as warning. */
export function summarizeAzureAlerts(body: unknown): MonitorCounts {
  if (!isRecord(body) || !Array.isArray(body.value) || body.value.length > 1000) throw new Error("azuremonitor_response_invalid");
  let alerting = 0, warning = 0;
  for (const a of body.value.filter(isRecord)) {
    const e = isRecord(a.properties) && isRecord(a.properties.essentials) ? a.properties.essentials : null;
    if (!e || e.monitorCondition !== "Fired" || e.alertState === "Closed") continue;
    const sev = boundedText(e.severity, 8);
    if (sev === "Sev0" || sev === "Sev1") alerting++; else warning++;
  }
  return { alerting, warning, ok: 0, noData: 0 };
}

export async function readAzureMonitorAlerts(input: { organizationId: string; tenantId: string; clientId: string; subscriptionId: string; resourceGroup: string | null; now: Date }, deps: CloudAlarmDeps = defaultCloudAlarmDeps): Promise<MonitorCounts> {
  for (const [k, v] of [["tenant", input.tenantId], ["client", input.clientId], ["subscription", input.subscriptionId]] as const) if (!GUID.test(v)) throw new Error(`azuremonitor_${k}_invalid`);
  if (input.resourceGroup !== null && !validResourceGroup(input.resourceGroup)) throw new Error("azuremonitor_resource_group_invalid");
  const assertion = await federatedToken(deps, input.organizationId, "azure_monitor", "api://AzureADTokenExchange", input.now);
  const body = new URLSearchParams({ client_id: input.clientId, scope: "https://management.azure.com/.default", grant_type: "client_credentials", client_assertion_type: "urn:ietf:params:oauth:client-assertion-type:jwt-bearer", client_assertion: assertion });
  const tokenText = await post(deps.fetchImpl, `https://login.microsoftonline.com/${input.tenantId}/oauth2/v2.0/token`, body.toString(), "application/x-www-form-urlencoded", "azuremonitor");
  let access: unknown; try { access = JSON.parse(tokenText)?.access_token; } catch { access = null; }
  if (typeof access !== "string" || !access) throw new Error("azuremonitor_token_unreadable");
  const q = new URLSearchParams({ "api-version": "2019-05-05-preview", monitorCondition: "Fired", pageCount: "1000", ...(input.resourceGroup ? { targetResourceGroup: input.resourceGroup } : {}) });
  const res = await deps.fetchImpl(`https://management.azure.com/subscriptions/${input.subscriptionId}/providers/Microsoft.AlertsManagement/alerts?${q}`, { method: "GET", redirect: "error", headers: { authorization: `Bearer ${access}`, accept: "application/json" }, signal: AbortSignal.timeout(15_000) });
  if (!res.ok) throw new Error(`azuremonitor_api_failed:${res.status}`);
  const text = await res.text();
  if (text.length > 2_000_000) throw new Error("azuremonitor_response_too_large");
  let parsed: unknown; try { parsed = JSON.parse(text); } catch { throw new Error("azuremonitor_response_invalid"); }
  return summarizeAzureAlerts(parsed);
}
