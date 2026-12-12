import "server-only";

import { randomUUID } from "node:crypto";
import { CloudWatchClient, DescribeAlarmsCommand, GetMetricDataCommand } from "@aws-sdk/client-cloudwatch";
import { CloudWatchLogsClient, GetQueryResultsCommand, StartQueryCommand, StopQueryCommand } from "@aws-sdk/client-cloudwatch-logs";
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
  describeAlarms: (input: { region: string; prefix: string | null; credentials: AwsSessionCredentials }) => Promise<Array<{ state: string }>>;
  /** One Metrics Insights query over a window, one value per minute; each result is one series. Read-only (cloudwatch:GetMetricData). */
  getMetricData?: (input: { region: string; query: string; from: Date; to: Date; periodSeconds: number; credentials: AwsSessionCredentials }) => Promise<Array<{ values: number[] }>>;
}
export interface CloudAlarmDepsLogs {
  /**
   * One Logs Insights query over a window that ends in "stats count(*) as v19_count by bin(1m)"; rows as returned.
   * Read-only (logs:StartQuery, logs:GetQueryResults, logs:StopQuery). Throws cloudwatch_logs_incomplete when the
   * query doesn't finish in time.
   */
  logsInsights?: (input: { region: string; logGroups: string[]; queryString: string; from: Date; to: Date; credentials: AwsSessionCredentials }) => Promise<Array<Array<{ field?: string; value?: string }>>>;
}
export interface AwsSessionCredentials { accessKeyId: string; secretAccessKey: string; sessionToken: string }
export const defaultCloudAlarmDeps: CloudAlarmDeps & CloudAlarmDepsLogs = {
  fetchImpl: fetch,
  sign: signDeployToken,
  describeAlarms: async ({ region, prefix, credentials }) => {
    const client = new CloudWatchClient({ ...AWS_REQUEST_TIMEOUTS, region, credentials, maxAttempts: 1 });
    const out = await client.send(new DescribeAlarmsCommand({ ...(prefix ? { AlarmNamePrefix: prefix } : {}), AlarmTypes: ["MetricAlarm", "CompositeAlarm"], MaxRecords: 100 }), { abortSignal: AbortSignal.timeout(15_000) });
    return [...(out.MetricAlarms ?? []), ...(out.CompositeAlarms ?? [])].map((a) => ({ state: a.StateValue ?? "INSUFFICIENT_DATA" }));
  },
  getMetricData: async ({ region, query, from, to, periodSeconds, credentials }) => {
    const client = new CloudWatchClient({ ...AWS_REQUEST_TIMEOUTS, region, credentials, maxAttempts: 1 });
    const out = await client.send(new GetMetricDataCommand({ StartTime: from, EndTime: to, MaxDatapoints: 2_000, MetricDataQueries: [{ Id: "v19", Expression: query, Period: periodSeconds, ReturnData: true }] }), { abortSignal: AbortSignal.timeout(15_000) });
    return (out.MetricDataResults ?? []).map((r) => ({ values: (r.Values ?? []).filter((v) => Number.isFinite(v)) }));
  },
  logsInsights: async ({ region, logGroups, queryString, from, to, credentials }) => {
    const client = new CloudWatchLogsClient({ ...AWS_REQUEST_TIMEOUTS, region, credentials, maxAttempts: 1 });
    const started = await client.send(new StartQueryCommand({ logGroupNames: logGroups, queryString, startTime: Math.floor(from.getTime() / 1000), endTime: Math.floor(to.getTime() / 1000), limit: 10_000 }), { abortSignal: AbortSignal.timeout(15_000) });
    const queryId = started.queryId;
    if (!queryId) throw new Error("cloudwatch_read_failed");
    const deadline = Date.now() + 20_000;
    while (Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 1_000));
      const out = await client.send(new GetQueryResultsCommand({ queryId }), { abortSignal: AbortSignal.timeout(10_000) });
      if (out.status === "Complete") return (out.results ?? []).map((row) => row.map((f) => ({ field: f.field, value: f.value })));
      if (out.status === "Failed" || out.status === "Cancelled" || out.status === "Timeout") throw new Error("cloudwatch_logs_incomplete");
    }
    await client.send(new StopQueryCommand({ queryId }), { abortSignal: AbortSignal.timeout(5_000) }).catch(() => undefined);
    throw new Error("cloudwatch_logs_incomplete");
  },
};

/** Logs Insights rows from "stats count(*) as v19_count by bin(1m)" as per-minute counts; malformed rows are refused. */
export function parseLogsInsightsCounts(rows: ReadonlyArray<ReadonlyArray<{ field?: string; value?: string }>>): Array<{ at: Date; count: number }> {
  return rows.slice(0, 5_000).map((row) => {
    const bin = row.find((f) => f.field === "bin(1m)")?.value, n = row.find((f) => f.field === "v19_count")?.value;
    const at = bin && /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}(\.\d{1,3})?$/.test(bin) ? Date.parse(`${bin.replace(" ", "T")}Z`) : NaN;
    const count = n !== undefined && /^\d{1,12}$/.test(n) ? Number(n) : NaN;
    if (Number.isNaN(at) || Number.isNaN(count)) throw new Error("cloudwatch_response_invalid");
    return { at: new Date(at), count };
  });
}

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

/** Trade a fresh V19 token for short-lived read credentials on the customer's role (AssumeRoleWithWebIdentity). */
async function assumeCloudWatchRole(input: { organizationId: string; region: string; roleArn: string; now: Date }, deps: CloudAlarmDeps): Promise<AwsSessionCredentials> {
  const token = await federatedToken(deps, input.organizationId, "aws_cloudwatch", "sts.amazonaws.com", input.now);
  const q = new URLSearchParams({ Action: "AssumeRoleWithWebIdentity", Version: "2011-06-15", RoleArn: input.roleArn, RoleSessionName: "v19-release-signal", WebIdentityToken: token, DurationSeconds: "900" });
  const xml = await post(deps.fetchImpl, `https://sts.${input.region}.amazonaws.com/`, q.toString(), "application/x-www-form-urlencoded", "cloudwatch");
  const pick = (tag: string) => xml.match(new RegExp(`<${tag}>([^<]+)</${tag}>`))?.[1] ?? "";
  const credentials = { accessKeyId: pick("AccessKeyId"), secretAccessKey: pick("SecretAccessKey"), sessionToken: pick("SessionToken") };
  if (!credentials.accessKeyId || !credentials.secretAccessKey || !credentials.sessionToken) throw new Error("cloudwatch_token_unreadable");
  return credentials;
}

/**
 * One series from a CloudWatch Metrics Insights query (SELECT …) over a window, for V19 Watch metric checks. Uses the
 * same keyless role as the alarm reader; the role also needs cloudwatch:GetMetricData. More or fewer than one series is
 * refused (metric_series_count:<n>) so V19 never guesses which line to compare.
 */
export async function readCloudWatchMetric(input: { organizationId: string; region: string; roleArn: string; query: string; from: Date; to: Date; now: Date }, deps: CloudAlarmDeps = defaultCloudAlarmDeps): Promise<number[]> {
  if (!AWS_REGION.test(input.region)) throw new Error("cloudwatch_region_invalid");
  if (!AWS_ROLE_ARN.test(input.roleArn)) throw new Error("cloudwatch_role_invalid");
  if (!/^select\s/i.test(input.query) || input.query.length > 1000) throw new Error("cloudwatch_query_invalid");
  if (!deps.getMetricData) throw new Error("cloudwatch_read_failed");
  const credentials = await assumeCloudWatchRole(input, deps);
  const minutes = Math.max(1, (input.to.getTime() - input.from.getTime()) / 60_000);
  const periodSeconds = Math.max(60, Math.ceil(minutes / 250) * 60);
  let series: Array<{ values: number[] }>;
  try { series = await deps.getMetricData({ region: input.region, query: input.query, from: input.from, to: input.to, periodSeconds, credentials }); }
  catch (err) { const s = (err as { $metadata?: { httpStatusCode?: number } })?.$metadata?.httpStatusCode; throw new Error(s ? `cloudwatch_api_failed:${s}` : "cloudwatch_read_failed"); }
  if (series.length !== 1) throw new Error(`metric_series_count:${series.length}`);
  return series[0]!.values.slice(0, 5_000);
}

/**
 * Matching log lines a minute from CloudWatch Logs Insights, for V19 Watch log checks. Same keyless role as the
 * alarm reader; the role also needs logs:StartQuery, logs:GetQueryResults and logs:StopQuery on the log groups.
 * V19 appends its own count, so `commands` must not aggregate (checked by parseLogsInsightsCheck before saving).
 */
export async function readCloudWatchLogCounts(input: { organizationId: string; region: string; roleArn: string; logGroups: string[]; commands: string; from: Date; to: Date; now: Date }, deps: CloudAlarmDeps & CloudAlarmDepsLogs = defaultCloudAlarmDeps): Promise<Array<{ at: Date; count: number }>> {
  if (!AWS_REGION.test(input.region)) throw new Error("cloudwatch_region_invalid");
  if (!AWS_ROLE_ARN.test(input.roleArn)) throw new Error("cloudwatch_role_invalid");
  if (!input.commands || input.commands.length > 1000 || input.logGroups.length === 0 || input.logGroups.length > 5) throw new Error("cloudwatch_query_invalid");
  if (!deps.logsInsights) throw new Error("cloudwatch_read_failed");
  const credentials = await assumeCloudWatchRole(input, deps);
  let rows: Array<Array<{ field?: string; value?: string }>>;
  try { rows = await deps.logsInsights({ region: input.region, logGroups: input.logGroups, queryString: `${input.commands} | stats count(*) as v19_count by bin(1m)`, from: input.from, to: input.to, credentials }); }
  catch (err) {
    if (err instanceof Error && err.message === "cloudwatch_logs_incomplete") throw err;
    const s = (err as { $metadata?: { httpStatusCode?: number } })?.$metadata?.httpStatusCode;
    throw new Error(s ? `cloudwatch_api_failed:${s}` : "cloudwatch_read_failed");
  }
  return parseLogsInsightsCounts(rows);
}

export async function readCloudWatchAlarms(input: { organizationId: string; region: string; roleArn: string; prefix: string | null; now: Date }, deps: CloudAlarmDeps = defaultCloudAlarmDeps): Promise<MonitorCounts> {
  if (!AWS_REGION.test(input.region)) throw new Error("cloudwatch_region_invalid");
  if (!AWS_ROLE_ARN.test(input.roleArn)) throw new Error("cloudwatch_role_invalid");
  if (input.prefix !== null && !validAlarmPrefix(input.prefix)) throw new Error("cloudwatch_prefix_invalid");
  const credentials = await assumeCloudWatchRole(input, deps);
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
