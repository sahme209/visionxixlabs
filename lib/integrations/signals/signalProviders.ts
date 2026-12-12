import "server-only";

import { ArgoCdClient, validateArgoCdBaseUrl } from "@/lib/integrations/argocd/argoCdClient";
import { FluxClient, validateFluxApiBaseUrl } from "@/lib/integrations/flux/fluxClient";
import { PagerDutyReadClient } from "@/lib/integrations/pagerduty/pagerDutyReadClient";
import { OpsgenieReadClient } from "@/lib/integrations/opsgenie/opsgenieReadClient";
import { SentryReadClient } from "@/lib/integrations/sentry/sentryReadClient";
import { DatadogReadClient, DATADOG_SITES, type DatadogSite } from "@/lib/integrations/datadog/datadogReadClient";
import { LaunchDarklyReadClient } from "@/lib/integrations/launchdarkly/launchDarklyReadClient";
import { UnleashReadClient, validateUnleashBaseUrl } from "@/lib/integrations/unleash/unleashReadClient";
import { JenkinsReadClient, validateJenkinsBaseUrl } from "@/lib/integrations/jenkins/jenkinsReadClient";
import { IncidentIoReadClient } from "@/lib/integrations/incidentio/incidentIoReadClient";
import { RootlyReadClient } from "@/lib/integrations/rootly/rootlyReadClient";
import { DynatraceReadClient, validateDynatraceEnvironmentUrl } from "@/lib/integrations/dynatrace/dynatraceReadClient";
import { PrometheusReadClient, parseLabelMatcher, validatePrometheusBaseUrl } from "@/lib/integrations/prometheus/prometheusReadClient";
import { NewRelicReadClient } from "@/lib/integrations/newrelic/newRelicReadClient";
import { HoneycombReadClient } from "@/lib/integrations/honeycomb/honeycombReadClient";
import { SplunkObservabilityReadClient, SPLUNK_REALMS, type SplunkRealm } from "@/lib/integrations/splunkobservability/splunkObservabilityReadClient";
import { ChecklyReadClient } from "@/lib/integrations/checkly/checklyReadClient";
import { ElasticReadClient, validateKibanaUrl } from "@/lib/integrations/elastic/elasticReadClient";
import { SplunkOnCallReadClient } from "@/lib/integrations/splunkoncall/splunkOnCallReadClient";
import { FireHydrantReadClient } from "@/lib/integrations/firehydrant/fireHydrantReadClient";
import { GrafanaOnCallReadClient, validateOnCallApiUrl } from "@/lib/integrations/grafanaoncall/grafanaOnCallReadClient";
import { CircleCiReadClient } from "@/lib/integrations/circleci/circleCiReadClient";
import { BuildkiteReadClient } from "@/lib/integrations/buildkite/buildkiteReadClient";
import { AzurePipelinesReadClient } from "@/lib/integrations/azurepipelines/azurePipelinesReadClient";
import { SonarCloudReadClient } from "@/lib/integrations/sonarcloud/sonarCloudReadClient";
import { RollbarReadClient } from "@/lib/integrations/rollbar/rollbarReadClient";
import { StatuspageReadClient } from "@/lib/integrations/statuspage/statuspageReadClient";
import { TerraformCloudReadClient } from "@/lib/integrations/terraformcloud/terraformCloudReadClient";
import { BugsnagReadClient } from "@/lib/integrations/bugsnag/bugsnagReadClient";
import { SUMO_DEPLOYMENTS, SumoLogicReadClient } from "@/lib/integrations/sumologic/sumoLogicReadClient";
import { AWS_REGION, AWS_ROLE_ARN, GUID, readAzureMonitorAlerts, readCloudWatchAlarms, validAlarmPrefix, validResourceGroup } from "@/lib/integrations/cloudalarms/cloudAlarmsReadClient";

/**
 * Read-only signal providers: GitOps controllers, incident tools, error tracking, monitoring and feature
 * flags. One closed union and one descriptor each, like the Batches providers. Connecting validates the
 * credential with one bounded read and stores it encrypted; every client is observation only.
 */
export const SIGNAL_PROVIDERS = ["argo_cd", "flux", "pagerduty", "opsgenie", "sentry", "datadog", "launchdarkly", "unleash", "jenkins", "prometheus", "incidentio", "rootly", "dynatrace", "newrelic", "honeycomb",
  "splunk_observability", "checkly", "elastic", "aws_cloudwatch", "azure_monitor", "splunk_oncall", "firehydrant", "grafana_oncall", "circleci", "buildkite", "azure_pipelines", "sonarcloud", "rollbar", "statuspage", "terraform_cloud", "bugsnag", "sumologic"] as const;
export type SignalProvider = (typeof SIGNAL_PROVIDERS)[number];
export const isSignalProvider = (v: unknown): v is SignalProvider => typeof v === "string" && (SIGNAL_PROVIDERS as readonly string[]).includes(v);

/** Non-secret settings saved beside the encrypted credential. */
export type SignalSettings = Record<string, string>;
/** Who is reading: keyless cloud providers sign a V19 token for this workspace. */
export interface SignalContext { organizationId: string; now: Date }
export interface SignalDescriptor {
  label: string;
  /** Validates untrusted input into non-secret settings and the secret fields to encrypt. */
  parse(input: Record<string, unknown>): Promise<{ settings: SignalSettings; secret: Record<string, string> }>;
  /** One bounded read proving the credential works; returns how many items it could see. */
  probe(settings: SignalSettings, secret: Record<string, string>, ctx: SignalContext): Promise<number>;
}

const str = (v: unknown, max = 4096) => (typeof v === "string" && v.length > 0 && v.length <= max && v.trim() === v ? v : null);
const need = <T>(v: T | null, code: string): T => { if (v === null) throw new Error(code); return v; };
const region = (v: unknown) => (v === "eu" ? "eu" : "us");
const optional = (v: unknown, max: number, code: string, ok: (x: string) => boolean = () => true): string | null => {
  if (v === undefined || v === null || v === "") return null;
  const x = str(v, max); if (x === null || !ok(x)) throw new Error(code); return x;
};
const total = (m: { alerting: number; warning: number; ok: number; noData: number }) => m.alerting + m.warning + m.ok + m.noData;

export const SIGNAL_DESCRIPTORS: Readonly<Record<SignalProvider, SignalDescriptor>> = Object.freeze({
  argo_cd: {
    label: "Argo CD",
    async parse(i) { return { settings: { baseUrl: await validateArgoCdBaseUrl(String(i.baseUrl ?? "").trim()), project: need(str(i.project, 63), "argocd_project_invalid") }, secret: { token: need(str(i.token), "credentials_required") } }; },
    async probe(s, k) { return (await new ArgoCdClient(s.baseUrl, s.project, { authMode: "bearer", token: k.token }).listApplications()).length; },
  },
  flux: {
    label: "Flux",
    async parse(i) { return { settings: { baseUrl: await validateFluxApiBaseUrl(String(i.baseUrl ?? "").trim()), namespace: need(str(i.namespace, 63), "flux_namespace_invalid") }, secret: { token: need(str(i.token), "credentials_required") } }; },
    async probe(s, k) { return (await new FluxClient(s.baseUrl, s.namespace, { authMode: "bearer", token: k.token }).listKustomizations()).length; },
  },
  pagerduty: {
    label: "PagerDuty",
    async parse(i) { return { settings: { region: region(i.region) }, secret: { token: need(str(i.token, 200), "credentials_required") } }; },
    async probe(s, k) { return (await new PagerDutyReadClient({ token: k.token, region: s.region as "us" | "eu" }).listOpenIncidents()).length; },
  },
  opsgenie: {
    label: "Opsgenie",
    async parse(i) { return { settings: { region: region(i.region) }, secret: { apiKey: need(str(i.apiKey, 64), "credentials_required") } }; },
    async probe(s, k) { return (await new OpsgenieReadClient({ apiKey: k.apiKey, region: s.region as "us" | "eu" }).listOpenAlerts()).length; },
  },
  sentry: {
    label: "Sentry",
    async parse(i) { return { settings: { org: need(str(i.org, 50), "sentry_scope_invalid"), project: need(str(i.project, 50), "sentry_scope_invalid"), region: region(i.region) === "eu" ? "de" : "us" }, secret: { token: need(str(i.token, 200), "credentials_required") } }; },
    async probe(s, k) { return (await new SentryReadClient(s.org, s.project, k.token, s.region as "us" | "de").newIssuesInRelease("v19-connection-check")).length; },
  },
  datadog: {
    label: "Datadog",
    async parse(i) {
      const site = String(i.site ?? "datadoghq.com");
      if (!(DATADOG_SITES as readonly string[]).includes(site)) throw new Error("datadog_site_invalid");
      return { settings: { site, tag: need(str(i.tag, 100), "datadog_tag_invalid") }, secret: { apiKey: need(str(i.apiKey, 64), "credentials_required"), appKey: need(str(i.appKey, 64), "credentials_required") } };
    },
    async probe(s, k) { return (await new DatadogReadClient(s.site as DatadogSite, k.apiKey, k.appKey).monitorsTagged(s.tag)).length; },
  },
  launchdarkly: {
    label: "LaunchDarkly",
    async parse(i) { return { settings: { project: need(str(i.project, 128), "launchdarkly_scope_invalid"), environment: need(str(i.environment, 128), "launchdarkly_scope_invalid") }, secret: { token: need(str(i.token, 200), "credentials_required") } }; },
    async probe(s, k) { return (await new LaunchDarklyReadClient(s.project, s.environment, { token: k.token }).listFlags()).length; },
  },
  unleash: {
    label: "Unleash",
    async parse(i) { return { settings: { baseUrl: await validateUnleashBaseUrl(String(i.baseUrl ?? "").trim()) }, secret: { token: need(str(i.token, 300), "credentials_required") } }; },
    async probe(s, k) { return (await new UnleashReadClient(s.baseUrl, k.token).listFlags()).length; },
  },
  jenkins: {
    label: "Jenkins",
    async parse(i) { return { settings: { baseUrl: await validateJenkinsBaseUrl(String(i.baseUrl ?? "").trim()), user: need(str(i.user, 100), "jenkins_credentials_invalid") }, secret: { token: need(str(i.token, 200), "credentials_required") } }; },
    async probe(s, k) { return (await new JenkinsReadClient(s.baseUrl, s.user, k.token).listJobs()).length; },
  },
  prometheus: {
    label: "Prometheus or Grafana",
    async parse(i) {
      const user = i.user === undefined || i.user === "" ? null : need(str(i.user, 100), "prometheus_user_invalid");
      const label = i.label === undefined || i.label === "" ? null : need(str(i.label, 200), "prometheus_label_invalid");
      if (label) parseLabelMatcher(label);
      return { settings: { baseUrl: await validatePrometheusBaseUrl(String(i.baseUrl ?? "").trim()), ...(user ? { user } : {}), ...(label ? { label } : {}) }, secret: { token: need(str(i.token, 2048), "credentials_required") } };
    },
    async probe(s, k) { return (await new PrometheusReadClient(s.baseUrl, { token: k.token, user: s.user }, parseLabelMatcher(s.label)).listAlerts()).length; },
  },
  incidentio: {
    label: "incident.io",
    async parse(i) { return { settings: {}, secret: { apiKey: need(str(i.apiKey, 200), "credentials_required") } }; },
    async probe(_s, k) { return (await new IncidentIoReadClient(k.apiKey).listLiveIncidents()).length; },
  },
  rootly: {
    label: "Rootly",
    async parse(i) { return { settings: {}, secret: { token: need(str(i.token, 300), "credentials_required") } }; },
    async probe(_s, k) { return (await new RootlyReadClient(k.token).listOpenIncidents()).length; },
  },
  dynatrace: {
    label: "Dynatrace",
    async parse(i) { return { settings: { baseUrl: await validateDynatraceEnvironmentUrl(String(i.baseUrl ?? "").trim()) }, secret: { token: need(str(i.token, 300), "credentials_required") } }; },
    async probe(s, k) { return (await new DynatraceReadClient(s.baseUrl, k.token).listOpenProblems()).length; },
  },
  newrelic: {
    label: "New Relic",
    async parse(i) { return { settings: { region: region(i.region) }, secret: { apiKey: need(str(i.apiKey, 100), "credentials_required") } }; },
    async probe(s, k) { return (await new NewRelicReadClient(k.apiKey, s.region as "us" | "eu").listOpenViolations()).length; },
  },
  honeycomb: {
    label: "Honeycomb",
    async parse(i) { return { settings: { region: region(i.region), dataset: need(str(i.dataset, 128), "honeycomb_dataset_invalid") }, secret: { apiKey: need(str(i.apiKey, 64), "credentials_required") } }; },
    async probe(s, k) { return (await new HoneycombReadClient(k.apiKey, s.dataset, s.region as "us" | "eu").listTriggers()).length; },
  },
  splunk_observability: {
    label: "Splunk Observability Cloud",
    async parse(i) {
      const realm = String(i.realm ?? "us0");
      if (!(SPLUNK_REALMS as readonly string[]).includes(realm)) throw new Error("splunkobs_realm_invalid");
      return { settings: { realm }, secret: { token: need(str(i.token, 64), "credentials_required") } };
    },
    async probe(s, k) { return (await new SplunkObservabilityReadClient(k.token, s.realm as SplunkRealm).listActiveIncidents()).length; },
  },
  checkly: {
    label: "Checkly",
    async parse(i) { return { settings: { accountId: need(str(i.accountId, 36), "checkly_account_invalid") }, secret: { apiKey: need(str(i.apiKey, 100), "credentials_required") } }; },
    async probe(s, k) { return (await new ChecklyReadClient(k.apiKey, s.accountId).listStatuses()).length; },
  },
  elastic: {
    label: "Elastic (Kibana alerting)",
    async parse(i) {
      const tag = optional(i.tag, 100, "elastic_tag_invalid");
      return { settings: { baseUrl: await validateKibanaUrl(String(i.baseUrl ?? "").trim()), ...(tag ? { tag } : {}) }, secret: { apiKey: need(str(i.apiKey, 400), "credentials_required") } };
    },
    async probe(s, k) { return (await new ElasticReadClient(s.baseUrl, k.apiKey, s.tag ?? null).listRules()).length; },
  },
  aws_cloudwatch: {
    label: "Amazon CloudWatch alarms",
    async parse(i) {
      const region = need(str(i.region, 30), "cloudwatch_region_invalid"), roleArn = need(str(i.roleArn, 600), "cloudwatch_role_invalid");
      if (!AWS_REGION.test(region)) throw new Error("cloudwatch_region_invalid");
      if (!AWS_ROLE_ARN.test(roleArn)) throw new Error("cloudwatch_role_invalid");
      const prefix = optional(i.prefix, 255, "cloudwatch_prefix_invalid", validAlarmPrefix);
      return { settings: { region, roleArn, ...(prefix ? { prefix } : {}) }, secret: {} };
    },
    async probe(s, _k, c) { return total(await readCloudWatchAlarms({ organizationId: c.organizationId, region: s.region, roleArn: s.roleArn, prefix: s.prefix ?? null, now: c.now })); },
  },
  azure_monitor: {
    label: "Azure Monitor alerts",
    async parse(i) {
      const ids = Object.fromEntries((["tenantId", "clientId", "subscriptionId"] as const).map((k) => {
        const v = str(i[k], 36); if (!v || !GUID.test(v)) throw new Error(`azuremonitor_${k.replace("Id", "")}_invalid`); return [k, v.toLowerCase()];
      }));
      const resourceGroup = optional(i.resourceGroup, 90, "azuremonitor_resource_group_invalid", validResourceGroup);
      return { settings: { ...ids, ...(resourceGroup ? { resourceGroup } : {}) }, secret: {} };
    },
    async probe(s, _k, c) { return total(await readAzureMonitorAlerts({ organizationId: c.organizationId, tenantId: s.tenantId, clientId: s.clientId, subscriptionId: s.subscriptionId, resourceGroup: s.resourceGroup ?? null, now: c.now })); },
  },
  splunk_oncall: {
    label: "Splunk On-Call",
    async parse(i) { return { settings: { apiId: need(str(i.apiId, 40), "splunkoncall_api_id_invalid") }, secret: { apiKey: need(str(i.apiKey, 64), "credentials_required") } }; },
    async probe(s, k) { return (await new SplunkOnCallReadClient(s.apiId, k.apiKey).listOpenIncidents()).length; },
  },
  firehydrant: {
    label: "FireHydrant",
    async parse(i) { return { settings: {}, secret: { token: need(str(i.token, 300), "credentials_required") } }; },
    async probe(_s, k) { return (await new FireHydrantReadClient(k.token).listActiveIncidents()).length; },
  },
  grafana_oncall: {
    label: "Grafana IRM (OnCall)",
    async parse(i) { return { settings: { baseUrl: await validateOnCallApiUrl(String(i.baseUrl ?? "").trim()) }, secret: { token: need(str(i.token, 300), "credentials_required") } }; },
    async probe(s, k) { return (await new GrafanaOnCallReadClient(s.baseUrl, k.token).listOpenAlertGroups()).length; },
  },
  circleci: {
    label: "CircleCI",
    async parse(i) { return { settings: { project: need(str(i.project, 220), "circleci_project_invalid"), branch: str(i.branch, 200) ?? "main" }, secret: { token: need(str(i.token, 100), "credentials_required") } }; },
    async probe(s, k) { return (await new CircleCiReadClient(k.token, s.project, s.branch).listJobs()).length; },
  },
  buildkite: {
    label: "Buildkite",
    async parse(i) {
      const branch = optional(i.branch, 200, "buildkite_branch_invalid");
      return { settings: { org: need(str(i.org, 100), "buildkite_org_invalid"), ...(branch ? { branch } : {}) }, secret: { token: need(str(i.token, 100), "credentials_required") } };
    },
    async probe(s, k) { return (await new BuildkiteReadClient(k.token, s.org, s.branch ?? null).listJobs()).length; },
  },
  azure_pipelines: {
    label: "Azure Pipelines",
    async parse(i) { return { settings: { org: need(str(i.org, 50), "azure_pipelines_org_invalid"), project: need(str(i.project, 64), "azure_pipelines_project_invalid") }, secret: { token: need(str(i.token, 100), "credentials_required") } }; },
    async probe(s, k) { return (await new AzurePipelinesReadClient(s.org, s.project, k.token).listJobs()).length; },
  },
  sonarcloud: {
    label: "SonarCloud",
    async parse(i) {
      const branch = optional(i.branch, 255, "sonarcloud_branch_invalid", (x) => /^[A-Za-z0-9_./@-]+$/.test(x));
      // No token reads a public project anonymously; a private project needs a read-only user token.
      const token = optional(i.token, 100, "sonarcloud_token_invalid");
      return { settings: { projectKey: need(str(i.projectKey, 400), "sonarcloud_project_invalid"), ...(branch ? { branch } : {}) }, secret: token ? { token } : ({} as Record<string, string>) };
    },
    async probe(s, k) { await new SonarCloudReadClient(s.projectKey, k.token ?? null, s.branch ?? null).qualityGate(); return 1; },
  },
  rollbar: {
    label: "Rollbar",
    async parse(i) { return { settings: { environment: need(str(i.environment, 64), "rollbar_environment_invalid") }, secret: { token: need(str(i.token, 64), "credentials_required") } }; },
    async probe(s, k) { return (await new RollbarReadClient(k.token, s.environment).listActiveItems()).length; },
  },
  statuspage: {
    label: "Statuspage",
    async parse(i) { return { settings: { page: need(str(i.page, 63), "statuspage_page_invalid") }, secret: {} }; },
    async probe(s) { return (await new StatuspageReadClient(s.page).listComponents()).length; },
  },
  terraform_cloud: {
    label: "HCP Terraform",
    async parse(i) { return { settings: { workspaceId: need(str(i.workspaceId, 40), "terraformcloud_workspace_invalid") }, secret: { token: need(str(i.token, 200), "credentials_required") } }; },
    async probe(s, k) { await new TerraformCloudReadClient(s.workspaceId, k.token).latestRun(); return 1; },
  },
  bugsnag: {
    label: "Bugsnag",
    async parse(i) { return { settings: { projectId: need(str(i.projectId, 24), "bugsnag_project_invalid"), stage: need(str(i.stage, 64), "bugsnag_stage_invalid") }, secret: { token: need(str(i.token, 64), "credentials_required") } }; },
    async probe(s, k) { return (await new BugsnagReadClient(k.token, s.projectId, s.stage).listOpenErrors()).length; },
  },
  sumologic: {
    label: "Sumo Logic",
    async parse(i) {
      const deployment = typeof i.deployment === "string" && i.deployment in SUMO_DEPLOYMENTS ? i.deployment : "us1";
      return { settings: { deployment, nameContains: need(str(i.nameContains, 100), "sumologic_filter_invalid") }, secret: { accessId: need(str(i.accessId, 40), "credentials_required"), accessKey: need(str(i.accessKey, 128), "credentials_required") } };
    },
    async probe(s, k) { return (await new SumoLogicReadClient(s.deployment, k.accessId, k.accessKey, s.nameContains).listMonitors()).length; },
  },
});

const PREFIX: Record<SignalProvider, string> = { argo_cd: "argocd_", flux: "flux_", pagerduty: "pagerduty_", opsgenie: "opsgenie_", sentry: "sentry_", datadog: "datadog_", launchdarkly: "launchdarkly_", unleash: "unleash_", jenkins: "jenkins_", prometheus: "prometheus_", incidentio: "incidentio_", rootly: "rootly_", dynatrace: "dynatrace_", newrelic: "newrelic_", honeycomb: "honeycomb_",
  splunk_observability: "splunkobs_", checkly: "checkly_", elastic: "elastic_", aws_cloudwatch: "cloudwatch_", azure_monitor: "azuremonitor_", splunk_oncall: "splunkoncall_", firehydrant: "firehydrant_", grafana_oncall: "grafanaoncall_", circleci: "circleci_", buildkite: "buildkite_", azure_pipelines: "azure_pipelines_", sonarcloud: "sonarcloud_", rollbar: "rollbar_", statuspage: "statuspage_", terraform_cloud: "terraformcloud_", bugsnag: "bugsnag_", sumologic: "sumologic_" };
/** Error codes safe to return; anything else collapses to a generic code so no provider text leaks. */
export function publicSignalError(provider: SignalProvider, error: unknown): string {
  const code = error instanceof Error ? error.message.split(":")[0] : "";
  return code === "credentials_required" || (code.startsWith(PREFIX[provider]) && /^[a-z_]{3,60}$/.test(code)) ? code : `${provider}_connection_failed`;
}
