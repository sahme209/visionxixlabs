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
  aws: { label: "configuration required", detail: "Assume-role connection code is implemented. Live validation requires broker credentials and customer IAM setup; inventory/security analysis remains preview-grade and write execution is not released.", href: "/docs/aws-setup", enabled: true },
  azure: { label: "preview", detail: "Credential-format validation and preview inventory are implemented. Live Azure SDK validation and provider-specific execution are not released.", href: "/docs/azure-setup", enabled: true },
  gcp: { label: "preview", detail: "Credential-format validation and preview inventory are implemented. Live Asset Inventory validation and provider-specific execution are not released.", href: "/docs/gcp-setup", enabled: true },
  github: { label: "available", detail: "Read repository context and inspect source/workflow evidence through a repository-scoped GitHub connection. Branch, pull-request and workflow actions have their own permissions and review requirements; this catalog does not establish execution readiness.", href: "/docs/integration-setup#github", enabled: true },
  gitlab: { label: "implementation review", detail: "Read-only repository and pipeline evidence has a gated workspace setup. General customer availability and live GitLab validation remain pending. Account sign-in and repository consent are separate.", href: "/docs/integration-setup#gitlab", enabled: true },
  cloudwatch: { label: "implementation review", detail: "Inbound event code exists; a released customer setup and end-to-end delivery path have not been verified.", href: "/docs", enabled: true },
  grafana: { label: "implementation review", detail: "Inbound event code exists; a released customer setup and end-to-end delivery path have not been verified.", href: "/docs", enabled: true },
  slack: { label: "implementation review", detail: "Notification code must not be confused with workflow synchronization. Customer OAuth and message delivery are not release-verified.", href: "/docs/integration-setup#slack", enabled: true },
  linear: { label: "planned", detail: "Issue creation/update is not advertised as available until OAuth and write behavior are release-verified.", href: "/docs", enabled: false },
  airflow: { label: "available", detail: "Validate the configured Airflow instance before browsing DAGs and monitoring runs. Triggers, retries and scheduling depend on the enabled workflow and exact operation checks; no run is started from this page.", href: "/docs/integration-setup#airflow", enabled: true },
  prefect: { label: "preview", detail: "Read-only client and desktop connection form are built. Live acceptance with a real account is pending; the Agent can inspect, never start, retry or cancel.", href: "/docs/batch-providers", enabled: true },
  dagster: { label: "preview", detail: "Read-only client and desktop connection form are built. Live acceptance with a real account is pending; the Agent can inspect, never start, retry or cancel.", href: "/docs/batch-providers", enabled: true },
  argo_workflows: { label: "preview", detail: "Read-only client and desktop connection form are built. Live acceptance with a real account is pending; the Agent can inspect, never start, retry or cancel.", href: "/docs/batch-providers", enabled: true },
  argo_cd: { label: "preview", detail: "Read-only client and desktop connection form are built (Settings → Release signals). Live acceptance with a real Argo CD instance is pending; V19 compares the applied commit with what it recorded and never syncs or rolls back.", href: "/docs/releaseops#release-signals", enabled: true },
  flux: { label: "preview", detail: "Read-only client and desktop connection form are built (Settings → Release signals). Live acceptance with a real cluster is pending; V19 compares the applied revision with what it recorded and never reconciles or suspends.", href: "/docs/releaseops#release-signals", enabled: true },
  pagerduty: { label: "preview", detail: "Read-only client and desktop connection form are built (Settings → Release signals). Live acceptance with a real account is pending; V19 shows open incidents and never triggers, acknowledges or resolves them.", href: "/docs/releaseops#release-signals", enabled: true },
  sentry: { label: "preview", detail: "Read-only client and desktop connection form are built (Settings → Release signals). Live acceptance with a real account is pending; V19 lists new issues first seen in a release and never resolves, assigns or mutes them.", href: "/docs/releaseops#release-signals", enabled: true },
  datadog: { label: "preview", detail: "Read-only client and desktop connection form are built (Settings → Release signals). Live acceptance with a real account is pending; V19 reads monitor states and never mutes or edits monitors.", href: "/docs/releaseops#release-signals", enabled: true },
  jenkins: { label: "preview", detail: "Read-only client and desktop connection form are built (Settings → Release signals). Live acceptance with a real Jenkins is pending; V19 reads jobs and build results and never starts, aborts or configures a job.", href: "/docs/releaseops#release-signals", enabled: true },
  incidentio: { label: "preview", detail: "Read-only client and desktop connection form are built (Settings → Release signals). Live acceptance with a real account is pending; V19 counts active (live) incidents and never declares, updates or resolves them.", href: "/docs/releaseops#release-signals", enabled: true },
  rootly: { label: "preview", detail: "Read-only client and desktop connection form are built (Settings → Release signals). Live acceptance with a real account is pending; V19 counts incidents without a resolved or closed time on the first page of 100 and never changes them.", href: "/docs/releaseops#release-signals", enabled: true },
  dynatrace: { label: "preview", detail: "Read-only client and desktop connection form are built (Settings → Release signals). Live acceptance with a real environment is pending; V19 counts open problems in release verification and never changes them.", href: "/docs/releaseops#release-signals", enabled: true },
  prometheus: { label: "preview", detail: "Read-only client and desktop connection form are built (Settings → Release signals). Live acceptance with a real Prometheus or Grafana Cloud instance is pending; V19 counts firing and pending alerts, optionally for one label value, in release verification and never changes alerts or rules.", href: "/docs/releaseops#release-signals", enabled: true },
  unleash: { label: "preview", detail: "Read-only client and desktop connection form are built (Settings → Release signals). Live acceptance with a real Unleash instance is pending; V19 reads flag state with a client token and never toggles flags.", href: "/docs/releaseops#release-signals", enabled: true },
  opsgenie: { label: "preview", detail: "Read-only client and desktop connection form are built (Settings → Release signals). Live acceptance with a real account is pending; V19 shows open alerts and never creates, acknowledges or closes them.", href: "/docs/releaseops#release-signals", enabled: true },
  launchdarkly: { label: "preview", detail: "Read-only client and desktop connection form are built (Settings → Release signals). Live acceptance with a real account is pending; V19 reads flag state and never toggles flags.", href: "/docs/releaseops#release-signals", enabled: true },
  vscode: { label: "preview", detail: "Extension code is tracked separately; marketplace installation and the shared authentication path require release verification.", href: "/docs", enabled: true },
  postgres: { label: "implementation review", detail: "DDL generation exists. A released connection, permissions test, and revocation journey are not end-to-end verified.", href: "/docs", enabled: true },
  mysql: { label: "implementation review", detail: "DDL generation exists. A released connection, permissions test, and revocation journey are not end-to-end verified.", href: "/docs", enabled: true },
};

export function publicCatalogEntries():PublicCatalogEntry[]{
 return INTEGRATIONS.map(i=>({id:i.id,name:i.name,job:JOB_BY_CATEGORY[i.category],
  availability:PUBLIC_AVAILABILITY[i.id]??{label:"planned",detail:"No verified customer path is published.",href:"/docs",enabled:false},
  operations:i.category==="monitoring"&&i.activation==="webhook_inbound"?["events"]:i.writeAccess==="none"?["read"]:["read","change"],
 }));
}
