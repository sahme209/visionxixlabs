import "server-only";

import { PagerDutyReadClient } from "@/lib/integrations/pagerduty/pagerDutyReadClient";
import { OpsgenieReadClient } from "@/lib/integrations/opsgenie/opsgenieReadClient";
import { SentryReadClient } from "@/lib/integrations/sentry/sentryReadClient";
import { DatadogReadClient, summarizeMonitors, type DatadogSite } from "@/lib/integrations/datadog/datadogReadClient";
import { LaunchDarklyReadClient, staleTemporaryFlags } from "@/lib/integrations/launchdarkly/launchDarklyReadClient";
import { UnleashReadClient } from "@/lib/integrations/unleash/unleashReadClient";
import { IncidentIoReadClient } from "@/lib/integrations/incidentio/incidentIoReadClient";
import { RootlyReadClient } from "@/lib/integrations/rootly/rootlyReadClient";
import { DynatraceReadClient, summarizeProblems } from "@/lib/integrations/dynatrace/dynatraceReadClient";
import { PrometheusReadClient, parseLabelMatcher, summarizeAlerts } from "@/lib/integrations/prometheus/prometheusReadClient";
import { NewRelicReadClient, summarizeViolations } from "@/lib/integrations/newrelic/newRelicReadClient";
import { HoneycombReadClient, summarizeTriggers } from "@/lib/integrations/honeycomb/honeycombReadClient";
import { SplunkObservabilityReadClient, summarizeSplunkIncidents, type SplunkRealm } from "@/lib/integrations/splunkobservability/splunkObservabilityReadClient";
import { ChecklyReadClient, summarizeCheckStatuses } from "@/lib/integrations/checkly/checklyReadClient";
import { ElasticReadClient, summarizeRules } from "@/lib/integrations/elastic/elasticReadClient";
import { readAzureMonitorAlerts, readCloudWatchAlarms } from "@/lib/integrations/cloudalarms/cloudAlarmsReadClient";
import { SplunkOnCallReadClient } from "@/lib/integrations/splunkoncall/splunkOnCallReadClient";
import { FireHydrantReadClient } from "@/lib/integrations/firehydrant/fireHydrantReadClient";
import { GrafanaOnCallReadClient } from "@/lib/integrations/grafanaoncall/grafanaOnCallReadClient";
import { verifyRelease, type Verification } from "@/lib/releaseops/releaseVerification";
import type { SignalProvider } from "./signalProviders";
import { SonarCloudReadClient, summarizeSonarGate } from "@/lib/integrations/sonarcloud/sonarCloudReadClient";
import { RollbarReadClient, summarizeRollbar } from "@/lib/integrations/rollbar/rollbarReadClient";
import { StatuspageReadClient, summarizeStatuspage } from "@/lib/integrations/statuspage/statuspageReadClient";
import { BugsnagReadClient, summarizeBugsnag } from "@/lib/integrations/bugsnag/bugsnagReadClient";
import { SumoLogicReadClient, summarizeSumoMonitors } from "@/lib/integrations/sumologic/sumoLogicReadClient";
import { TerraformCloudReadClient, summarizeTerraformRun } from "@/lib/integrations/terraformcloud/terraformCloudReadClient";
import type { WatchSignal } from "@/lib/watch/watchKernel";

/**
 * Reads every connected release signal for one release, in parallel and independently: a provider that
 * is not connected or fails is reported as unavailable and never blocks the others. Read-only.
 */
export type Loader = (provider: SignalProvider) => Promise<{ settings: Record<string, string>; secret: Record<string, string>; organizationId?: string }>;
export interface ReleaseSignals {
  release: string;
  incidents: { pagerduty: number | null; opsgenie: number | null; incidentio: number | null; rootly: number | null; splunk_oncall: number | null; firehydrant: number | null; grafana_oncall: number | null };
  newIssues: Array<{ title: string; level: string | null; count: number | null; url: string | null }> | null;
  monitors: { alerting: number; warning: number; ok: number; noData: number } | null;
  staleFlags: string[] | null;
  unavailable: SignalProvider[];
  /** V19 Watch's verdict for the services this commit is live on (null when not asked or unreadable). */
  watch: WatchSignal[] | null;
  verification: Verification;
}

const need = (v: string | undefined): string => { if (!v) throw new Error("workspace_required"); return v; };

export async function readReleaseSignals(load: Loader, input: { release: string; verifyChecks: Array<{ key: string; status: string }> | null; now: Date; watch?: WatchSignal[] | null }): Promise<ReleaseSignals> {
  const unavailable: SignalProvider[] = [];
  const attempt = async <T>(provider: SignalProvider, read: (c: { settings: Record<string, string>; secret: Record<string, string>; organizationId?: string }) => Promise<T>): Promise<T | null> => {
    try { return await read(await load(provider)); } catch { unavailable.push(provider); return null; }
  };
  const [pd, og, issues, ddMonitors, flags, unleashStale, promAlerts, iio, rootly, dtProblems, nrViolations, hcTriggers, splunkObs, checkly, elastic, cloudwatch, azureMonitor, splunkOnCall, fireHydrant, grafanaOnCall, sonar, rollbar, statuspage, terraform, bugsnag, sumo] = await Promise.all([
    attempt("pagerduty", async (c) => (await new PagerDutyReadClient({ token: c.secret.token, region: c.settings.region as "us" | "eu" }).listOpenIncidents()).length),
    attempt("opsgenie", async (c) => (await new OpsgenieReadClient({ apiKey: c.secret.apiKey, region: c.settings.region as "us" | "eu" }).listOpenAlerts()).length),
    attempt("sentry", async (c) => (await new SentryReadClient(c.settings.org, c.settings.project, c.secret.token, c.settings.region as "us" | "de").newIssuesInRelease(input.release)).map((i) => ({ title: i.title, level: i.level, count: i.count, url: i.url }))),
    attempt("datadog", async (c) => summarizeMonitors(await new DatadogReadClient(c.settings.site as DatadogSite, c.secret.apiKey, c.secret.appKey).monitorsTagged(c.settings.tag))),
    attempt("launchdarkly", async (c) => staleTemporaryFlags(await new LaunchDarklyReadClient(c.settings.project, c.settings.environment, { token: c.secret.token }).listFlags(), input.now).map((f) => f.key)),
    attempt("unleash", async (c) => (await new UnleashReadClient(c.settings.baseUrl, c.secret.token).listFlags()).filter((f) => f.stale && f.enabled).map((f) => f.name)),
    attempt("prometheus", async (c) => summarizeAlerts(await new PrometheusReadClient(c.settings.baseUrl, { token: c.secret.token, user: c.settings.user }, parseLabelMatcher(c.settings.label)).listAlerts())),
    attempt("incidentio", async (c) => (await new IncidentIoReadClient(c.secret.apiKey).listLiveIncidents()).length),
    attempt("rootly", async (c) => (await new RootlyReadClient(c.secret.token).listOpenIncidents()).length),
    attempt("dynatrace", async (c) => summarizeProblems(await new DynatraceReadClient(c.settings.baseUrl, c.secret.token).listOpenProblems())),
    attempt("newrelic", async (c) => summarizeViolations(await new NewRelicReadClient(c.secret.apiKey, c.settings.region as "us" | "eu").listOpenViolations())),
    attempt("honeycomb", async (c) => summarizeTriggers(await new HoneycombReadClient(c.secret.apiKey, c.settings.dataset, c.settings.region as "us" | "eu").listTriggers())),
    attempt("splunk_observability", async (c) => summarizeSplunkIncidents(await new SplunkObservabilityReadClient(c.secret.token, c.settings.realm as SplunkRealm).listActiveIncidents())),
    attempt("checkly", async (c) => summarizeCheckStatuses(await new ChecklyReadClient(c.secret.apiKey, c.settings.accountId).listStatuses())),
    attempt("elastic", async (c) => summarizeRules(await new ElasticReadClient(c.settings.baseUrl, c.secret.apiKey, c.settings.tag ?? null).listRules())),
    attempt("aws_cloudwatch", async (c) => readCloudWatchAlarms({ organizationId: need(c.organizationId), region: c.settings.region, roleArn: c.settings.roleArn, prefix: c.settings.prefix ?? null, now: input.now })),
    attempt("azure_monitor", async (c) => readAzureMonitorAlerts({ organizationId: need(c.organizationId), tenantId: c.settings.tenantId, clientId: c.settings.clientId, subscriptionId: c.settings.subscriptionId, resourceGroup: c.settings.resourceGroup ?? null, now: input.now })),
    attempt("splunk_oncall", async (c) => (await new SplunkOnCallReadClient(c.settings.apiId, c.secret.apiKey).listOpenIncidents()).length),
    attempt("firehydrant", async (c) => (await new FireHydrantReadClient(c.secret.token).listActiveIncidents()).length),
    attempt("grafana_oncall", async (c) => (await new GrafanaOnCallReadClient(c.settings.baseUrl, c.secret.token).listOpenAlertGroups()).length),
    attempt("sonarcloud", async (c) => summarizeSonarGate(await new SonarCloudReadClient(c.settings.projectKey, c.secret.token ?? null, c.settings.branch ?? null).qualityGate())),
    attempt("rollbar", async (c) => summarizeRollbar(await new RollbarReadClient(c.secret.token, c.settings.environment).listActiveItems())),
    attempt("statuspage", async (c) => summarizeStatuspage(await new StatuspageReadClient(c.settings.page).listComponents())),
    attempt("terraform_cloud", async (c) => summarizeTerraformRun(await new TerraformCloudReadClient(c.settings.workspaceId, c.secret.token).latestRun())),
    attempt("bugsnag", async (c) => summarizeBugsnag(await new BugsnagReadClient(c.secret.token, c.settings.projectId, c.settings.stage).listOpenErrors())),
    attempt("sumologic", async (c) => summarizeSumoMonitors(await new SumoLogicReadClient(c.settings.deployment, c.secret.accessId, c.secret.accessKey, c.settings.nameContains).listMonitors())),
  ]);
  // Every monitoring source (Datadog, Prometheus/Grafana, Dynatrace, New Relic, Honeycomb, Splunk Observability,
  // Checkly, Elastic, CloudWatch, Azure Monitor, SonarCloud quality gate, Rollbar open errors, Statuspage components, HCP Terraform newest run) feeds the monitor verdict; any one is enough.
  const parts = [ddMonitors, promAlerts, dtProblems, nrViolations, hcTriggers, splunkObs, checkly, elastic, cloudwatch, azureMonitor, sonar, rollbar, statuspage, terraform, bugsnag, sumo].filter((m): m is NonNullable<typeof m> => m !== null);
  const monitors = parts.length === 0 ? null : parts.reduce((a, m) => ({ alerting: a.alerting + m.alerting, warning: a.warning + m.warning, ok: a.ok + m.ok, noData: a.noData + m.noData }), { alerting: 0, warning: 0, ok: 0, noData: 0 });
  return {
    release: input.release,
    incidents: { pagerduty: pd, opsgenie: og, incidentio: iio, rootly, splunk_oncall: splunkOnCall, firehydrant: fireHydrant, grafana_oncall: grafanaOnCall },
    newIssues: issues,
    monitors,
    staleFlags: flags === null && unleashStale === null ? null : [...(flags ?? []), ...(unleashStale ?? [])],
    unavailable: unavailable.sort(),
    watch: input.watch ?? null,
    verification: verifyRelease({ newIssues: issues, monitors, verifyChecks: input.verifyChecks, watch: input.watch ?? null }),
  };
}
