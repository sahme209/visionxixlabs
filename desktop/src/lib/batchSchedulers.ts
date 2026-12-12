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
  { id: "control_m", label: "Control-M", urlLabel: "Automation API URL", urlHint: "https://ctm.example.com:8443/automation-api", tokenLabel: "API key", tokenHelp: "A Control-M Automation API key for a user who can view, order, hold, free and kill the jobs.", jobNoun: "job", pauseVerb: "Hold", resumeVerb: "Free" },
  { id: "databricks", label: "Databricks Jobs", urlLabel: "Workspace URL", urlHint: "https://dbc-1234.cloud.databricks.com", tokenLabel: "Access token", tokenHelp: "A personal access token or service principal token with Can Manage Run on the jobs.", jobNoun: "job", pauseVerb: "Pause", resumeVerb: "Resume" },
  { id: "kubernetes_cronjobs", label: "Kubernetes CronJobs", urlLabel: "API server URL", urlHint: "https://k8s.example.com:6443", tokenLabel: "Service account token", tokenHelp: "A token for a service account allowed to get and list cronjobs and jobs, create and patch jobs and patch cronjobs in this namespace.", namespace: true, ca: true, jobNoun: "CronJob", pauseVerb: "Suspend", resumeVerb: "Resume" },
  { id: "prefect", label: "Prefect", urlLabel: "API URL", urlHint: "https://api.prefect.cloud/api/accounts/…/workspaces/…", tokenLabel: "API key", tokenHelp: "A Prefect API key (or service account key) that can read and run deployments.", jobNoun: "deployment", pauseVerb: "Pause", resumeVerb: "Resume" },
  { id: "dagster", label: "Dagster", urlLabel: "Deployment URL", urlHint: "https://your-org.dagster.cloud/prod", tokenLabel: "User token", tokenHelp: "A Dagster+ user token with Launcher (or Editor) access to the deployment.", jobNoun: "job", pauseVerb: "Stop schedule", resumeVerb: "Start schedule" },
  { id: "argo_workflows", label: "Argo Workflows", urlLabel: "Argo Server URL", urlHint: "https://argo.example.com", tokenLabel: "Argo token", tokenHelp: "A bearer token for a service account that can read, submit and stop workflows and suspend cron workflows in this namespace.", namespace: true, jobNoun: "workflow", pauseVerb: "Suspend", resumeVerb: "Resume" },
];

export const batchSchedulerInfo = (id: BatchProviderId) => BATCH_SCHEDULERS.find((s) => s.id === id)!;

type RunState = "queued" | "running" | "succeeded" | "failed" | "cancelled" | "unknown";

/** Plain words for a run's state, the same on every scheduler. */
export const RUN_WORD: Record<RunState, string> = { failed: "Failed", unknown: "Outcome unknown", running: "Running", queued: "Waiting", succeeded: "Succeeded", cancelled: "Cancelled" };
export const RUN_DOT: Record<RunState, string> = { failed: "bg-rose-400", unknown: "bg-zinc-500", running: "bg-sky-400", queued: "bg-zinc-400", succeeded: "bg-emerald-400", cancelled: "bg-zinc-600" };

/** Lower = needs a person sooner. Failed first, then unknown, running, waiting; no run last. */
export function urgency(state: RunState | null | undefined, paused: boolean | null): number {
  const rank: Record<RunState, number> = { failed: 0, unknown: 1, running: 2, queued: 3, succeeded: 5, cancelled: 5 };
  return state ? rank[state] : paused ? 4 : 6;
}

/** True when the timestamp carries a zone. Control-M times don't, so they're never turned into "x ago". */
const zoned = (iso: string) => /(Z|[+-]\d\d:?\d\d)$/.test(iso);

/** "just now", "4 min ago", "3 h ago", "2 d ago"; zone-less times stay as written. */
export function ago(iso: string | null, now = Date.now()): string {
  if (!iso) return "not started";
  if (!zoned(iso)) return `${iso.slice(0, 16).replace("T", " ")} (scheduler time)`;
  const s = Math.max(0, Math.round((now - Date.parse(iso)) / 1000));
  if (!Number.isFinite(s)) return "—";
  if (s < 45) return "just now";
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86_400) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86_400)} d ago`;
}

/** "4m 12s", "1h 03m"; null when either end can't be read. */
export function duration(startIso: string | null, endIso: string | null, now = Date.now()): string | null {
  if (!startIso) return null;
  const end = endIso ? Date.parse(endIso) : now;
  const ms = end - Date.parse(startIso);
  if (!Number.isFinite(ms) || ms < 0) return null;
  const sec = Math.round(ms / 1000);
  if (sec < 60) return `${sec}s`;
  if (sec < 3600) return `${Math.floor(sec / 60)}m ${String(sec % 60).padStart(2, "0")}s`;
  return `${Math.floor(sec / 3600)}h ${String(Math.floor((sec % 3600) / 60)).padStart(2, "0")}m`;
}
