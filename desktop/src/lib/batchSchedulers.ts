import type { BatchProviderId } from "./desktopClient";

/**
 * The batch schedulers V19 connects to beside Airflow. One list for the
 * connection cards (Apps & Skills) and the Other schedulers view in Batches, so labels,
 * hints and the pause wording never drift apart.
 */
export interface BatchSchedulerInfo {
  id: BatchProviderId;
  label: string;
  urlLabel: string;
  urlHint: string;
  tokenLabel: string;
  /** Short note on what token to create and what it needs. */
  tokenHelp: string;
  namespace?: boolean;
  /** Kubernetes only: optional PEM CA for API servers whose certificate is not publicly trusted. */
  ca?: boolean;
  /** What a "job" is called in this scheduler. */
  jobNoun: string;
  /** Wording for pause/resume. Control-M holds and frees runs rather than pausing schedules. */
  pauseVerb: string;
  resumeVerb: string;
}

export const BATCH_SCHEDULERS: readonly BatchSchedulerInfo[] = [
  { id: "control_m", label: "Control-M", urlLabel: "Automation API URL", urlHint: "https://ctm.example.com:8443/automation-api", tokenLabel: "API key", tokenHelp: "A Control-M Automation API key for a user who can view, order, hold and free the jobs.", jobNoun: "job", pauseVerb: "Hold", resumeVerb: "Free" },
  { id: "databricks", label: "Databricks Jobs", urlLabel: "Workspace URL", urlHint: "https://dbc-1234.cloud.databricks.com", tokenLabel: "Access token", tokenHelp: "A personal access token or service principal token with Can Manage Run on the jobs.", jobNoun: "job", pauseVerb: "Pause", resumeVerb: "Resume" },
  { id: "kubernetes_cronjobs", label: "Kubernetes CronJobs", urlLabel: "API server URL", urlHint: "https://k8s.example.com:6443", tokenLabel: "Service account token", tokenHelp: "A token for a service account allowed to get and list cronjobs and jobs, create jobs and patch cronjobs in this namespace.", namespace: true, ca: true, jobNoun: "CronJob", pauseVerb: "Suspend", resumeVerb: "Resume" },
  { id: "prefect", label: "Prefect", urlLabel: "API URL", urlHint: "https://api.prefect.cloud/api/accounts/…/workspaces/…", tokenLabel: "API key", tokenHelp: "A Prefect API key (or service account key) that can read and run deployments.", jobNoun: "deployment", pauseVerb: "Pause", resumeVerb: "Resume" },
  { id: "dagster", label: "Dagster", urlLabel: "Deployment URL", urlHint: "https://your-org.dagster.cloud/prod", tokenLabel: "User token", tokenHelp: "A Dagster+ user token with Launcher (or Editor) access to the deployment.", jobNoun: "job", pauseVerb: "Stop schedule", resumeVerb: "Start schedule" },
  { id: "argo_workflows", label: "Argo Workflows", urlLabel: "Argo Server URL", urlHint: "https://argo.example.com", tokenLabel: "Argo token", tokenHelp: "A bearer token for a service account that can read workflows and submit and suspend cron workflows in this namespace.", namespace: true, jobNoun: "workflow", pauseVerb: "Suspend", resumeVerb: "Resume" },
];

export const batchSchedulerInfo = (id: BatchProviderId) => BATCH_SCHEDULERS.find((s) => s.id === id)!;
