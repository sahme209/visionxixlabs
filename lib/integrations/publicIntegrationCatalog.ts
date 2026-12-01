/** Public catalog presentation only; never connection state or admission authority. */
import { INTEGRATIONS, type Integration } from "./integrationRegistry";
export type PublicAvailability = {label:string;detail:string;href:string;enabled:boolean};
export type CatalogJob = "cloud" | "source" | "work" | "communication" | "operations" | "data";
export type CatalogOperation = "read" | "change" | "events";
export const CATALOG_JOBS: ReadonlyArray<{id:CatalogJob;label:string}> = [
 {id:"cloud",label:"Cloud delivery"},{id:"source",label:"Source & CI"},{id:"work",label:"Work tracking"},
 {id:"communication",label:"Communication"},{id:"operations",label:"Orchestration & observability"},{id:"data",label:"Data"},
];
const JOB_BY_CATEGORY: Record<Integration["category"],CatalogJob> = {cloud:"cloud",vcs:"source",ide:"source",incidents:"work",communications:"communication",orchestration:"operations",monitoring:"operations",db:"data"};
export type PublicCatalogEntry = {id:string;name:string;job:CatalogJob;availability:PublicAvailability;operations:CatalogOperation[]};
export const PUBLIC_AVAILABILITY: Readonly<Record<string, PublicAvailability>> = {
  aws: { label: "configuration required", detail: "Connect an AWS account through an IAM role you create. Inventory and security views are in preview, and V19 makes no changes to your account from this connection.", href: "/docs/aws-setup", enabled: true },
  azure: { label: "preview", detail: "Preview: V19 checks the credential format and shows a preview inventory. It does not yet confirm access with Azure, and it makes no changes to your subscription.", href: "/docs/azure-setup", enabled: true },
  gcp: { label: "preview", detail: "Preview: V19 checks the credential format and shows a preview inventory. It does not yet confirm access with Google Cloud, and it makes no changes to your project.", href: "/docs/gcp-setup", enabled: true },
  github: { label: "available", detail: "Read repository context and inspect source/workflow evidence through a repository-scoped GitHub connection. Branch, pull-request and workflow actions each need their own permission and follow your approval rules.", href: "/docs/integration-setup#github", enabled: true },
  gitlab: { label: "implementation review", detail: "Read-only repository and pipeline information. Early preview: it has to be turned on for your workspace and hasn't been tested against a customer's GitLab yet. Signing in and choosing repositories are separate steps.", href: "/docs/integration-setup#gitlab", enabled: true },
  cloudwatch: { label: "implementation review", detail: "Early preview: V19 can receive these alerts, but there is no customer setup guide yet and delivery hasn't been tested end to end.", href: "/docs", enabled: true },
  grafana: { label: "implementation review", detail: "Early preview: V19 can receive these alerts, but there is no customer setup guide yet and delivery hasn't been tested end to end.", href: "/docs", enabled: true },
  slack: { label: "implementation review", detail: "Early preview: post release notifications to a Slack channel. It sends messages only; it doesn't sync workflows. Delivery hasn't been confirmed with a customer workspace yet.", href: "/docs/integration-setup#slack", enabled: true },
  linear: { label: "planned", detail: "Planned: creating and updating Linear issues isn't available yet.", href: "/docs", enabled: false },
  airflow: { label: "available", detail: "Validate the configured Airflow instance before browsing DAGs and monitoring runs. Triggers, retries and scheduling depend on the enabled workflow and exact operation checks; no run is started from this page.", href: "/docs/integration-setup#airflow", enabled: true },
  prefect: { label: "preview", detail: "Read-only. Connect it from Batches in the desktop app. Not yet tested against a real account; the Agent can inspect, never start, retry or cancel.", href: "/docs/batch-providers", enabled: true },
  dagster: { label: "preview", detail: "Read-only. Connect it from Batches in the desktop app. Not yet tested against a real account; the Agent can inspect, never start, retry or cancel.", href: "/docs/batch-providers", enabled: true },
  argo_workflows: { label: "preview", detail: "Read-only. Connect it from Batches in the desktop app. Not yet tested against a real account; the Agent can inspect, never start, retry or cancel.", href: "/docs/batch-providers", enabled: true },
  argo_cd: { label: "preview", detail: "Read-only. Connect it in the desktop app under Settings → Release signals. Not yet tested against a real Argo CD instance; V19 compares the applied commit with what it recorded and never syncs or rolls back.", href: "/docs/releaseops#release-signals", enabled: true },
  flux: { label: "preview", detail: "Read-only. Connect it in the desktop app under Settings → Release signals. Not yet tested against a real cluster; V19 compares the applied revision with what it recorded and never reconciles or suspends.", href: "/docs/releaseops#release-signals", enabled: true },
  pagerduty: { label: "preview", detail: "Read-only. Connect it in the desktop app under Settings → Release signals. Not yet tested against a real account; V19 shows open incidents and never triggers, acknowledges or resolves them.", href: "/docs/releaseops#release-signals", enabled: true },
  sentry: { label: "preview", detail: "Read-only. Connect it in the desktop app under Settings → Release signals. Not yet tested against a real account; V19 lists new issues first seen in a release and never resolves, assigns or mutes them.", href: "/docs/releaseops#release-signals", enabled: true },
  datadog: { label: "preview", detail: "Read-only. Connect it in the desktop app under Settings → Release signals. Not yet tested against a real account; V19 reads monitor states and never mutes or edits monitors.", href: "/docs/releaseops#release-signals", enabled: true },
  jenkins: { label: "preview", detail: "Read-only. Connect it in the desktop app under Settings → Release signals. Not yet tested against a real Jenkins; V19 reads jobs and build results and never starts, aborts or configures a job.", href: "/docs/releaseops#release-signals", enabled: true },
  incidentio: { label: "preview", detail: "Read-only. Connect it in the desktop app under Settings → Release signals. Not yet tested against a real account; V19 counts active (live) incidents and never declares, updates or resolves them.", href: "/docs/releaseops#release-signals", enabled: true },
  rootly: { label: "preview", detail: "Read-only. Connect it in the desktop app under Settings → Release signals. Not yet tested against a real account; V19 counts incidents without a resolved or closed time on the first page of 100 and never changes them.", href: "/docs/releaseops#release-signals", enabled: true },
  dynatrace: { label: "preview", detail: "Read-only. Connect it in the desktop app under Settings → Release signals. Not yet tested against a real environment; V19 counts open problems in release verification and never changes them.", href: "/docs/releaseops#release-signals", enabled: true },
  newrelic: { label: "preview", detail: "Read-only. Connect it in the desktop app under Settings → Release signals. Not yet tested against a real account; V19 counts open alert violations in release verification and never changes them.", href: "/docs/releaseops#release-signals", enabled: true },
  honeycomb: { label: "preview", detail: "Read-only. Connect it in the desktop app under Settings → Release signals. Not yet tested against a real team; V19 counts firing triggers in release verification and never changes them.", href: "/docs/releaseops#release-signals", enabled: true },
  prometheus: { label: "preview", detail: "Read-only. Connect it in the desktop app under Settings → Release signals. Not yet tested against a real Prometheus or Grafana Cloud instance; V19 counts firing and pending alerts, optionally for one label value, in release verification and never changes alerts or rules.", href: "/docs/releaseops#release-signals", enabled: true },
  unleash: { label: "preview", detail: "Read-only. Connect it in the desktop app under Settings → Release signals. Not yet tested against a real Unleash instance; V19 reads flag state with a client token and never toggles flags.", href: "/docs/releaseops#release-signals", enabled: true },
  opsgenie: { label: "preview", detail: "Read-only. Connect it in the desktop app under Settings → Release signals. Not yet tested against a real account; V19 shows open alerts and never creates, acknowledges or closes them.", href: "/docs/releaseops#release-signals", enabled: true },
  launchdarkly: { label: "preview", detail: "Read-only. Connect it in the desktop app under Settings → Release signals. Not yet tested against a real account; V19 reads flag state and never toggles flags.", href: "/docs/releaseops#release-signals", enabled: true },
  vscode: { label: "preview", detail: "Preview: the VS Code extension isn't in the Marketplace yet, and signing in through it isn't finished.", href: "/docs", enabled: true },
  postgres: { label: "implementation review", detail: "Early preview: V19 can draft schema changes. Connecting a database, checking its permissions and removing access aren't available yet.", href: "/docs", enabled: true },
  mysql: { label: "implementation review", detail: "Early preview: V19 can draft schema changes. Connecting a database, checking its permissions and removing access aren't available yet.", href: "/docs", enabled: true },
};

export function publicCatalogEntries():PublicCatalogEntry[]{
 return INTEGRATIONS.map(i=>({id:i.id,name:i.name,job:JOB_BY_CATEGORY[i.category],
  availability:PUBLIC_AVAILABILITY[i.id]??{label:"planned",detail:"Not available yet.",href:"/docs",enabled:false},
  operations:i.category==="monitoring"&&i.activation==="webhook_inbound"?["events"]:i.writeAccess==="none"?["read"]:["read","change"],
 }));
}
