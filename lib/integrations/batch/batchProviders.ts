import "server-only";

import { lookup } from "node:dns/promises";
import { PrefectClient, validatePrefectApiUrl } from "@/lib/integrations/prefect/prefectClient";
import { DagsterClient, validateDagsterBaseUrl } from "@/lib/integrations/dagster/dagsterClient";
import { ArgoWorkflowsClient, validateArgoBaseUrl } from "@/lib/integrations/argo/argoWorkflowsClient";
import { httpsTransport, validateSchedulerUrl, type SchedulerTransport } from "./schedulerHttp";
import type { SchedulerAdapter, WriteGuard } from "./schedulerTypes";
import { PrefectScheduler } from "./adapters/prefect";
import { DagsterScheduler } from "./adapters/dagster";
import { ArgoScheduler } from "./adapters/argo";
import { ControlMScheduler } from "./adapters/controlm";
import { DatabricksScheduler } from "./adapters/databricks";
import { KubernetesCronJobScheduler } from "./adapters/kubernetes";

/**
 * Batch schedulers beside Airflow: Prefect, Dagster, Argo Workflows,
 * Control-M, Databricks Jobs and Kubernetes CronJobs. One closed union and one
 * descriptor per provider, so routes and tools never branch on free-form strings.
 *
 * A connection is read-only unless the connecting owner/admin also ticked
 * "Allow governed actions" (`actionsEnabled`). Even then, run now / pause /
 * resume only go through the governed actions route (fresh authority, current
 * connection, Governance enrollment check and an evidence record written first).
 */
export const BATCH_PROVIDERS = ["prefect", "dagster", "argo_workflows", "control_m", "databricks", "kubernetes_cronjobs"] as const;
export type BatchProvider = (typeof BATCH_PROVIDERS)[number];
export const isBatchProvider = (v: unknown): v is BatchProvider => typeof v === "string" && (BATCH_PROVIDERS as readonly string[]).includes(v);

export type BatchClient = PrefectClient | DagsterClient | ArgoWorkflowsClient | SchedulerAdapter;
/** Non-secret metadata saved beside the encrypted credential. */
export type BatchMetadata = { baseUrl: string; namespace?: string; inventoryCount: number; actionsEnabled?: boolean; customCa?: boolean;
  /** V19 checks this scheduler every 5 minutes and opens an incident (so On-call pages) when a job's latest run failed. */
  pageOnFailure?: boolean };
/** What is encrypted: the token and, for Kubernetes, an optional CA bundle. */
export type BatchSecret = { token: string; ca?: string };
export type ParsedBatchInput = { baseUrl: string; token: string; namespace?: string; ca?: string };

const DNS_LABEL = /^[a-z0-9]([-a-z0-9]{0,61}[a-z0-9])?$/;
const secret = (v: unknown) => (typeof v === "string" && v.length > 0 && v.length <= 4096 && v.trim() === v ? v : null);
const resolveHost = async (host: string) => (await lookup(host, { all: true, verbatim: true })).map((a) => a.address);
function namespaceOf(i: Record<string, unknown>, code: string): string {
  const namespace = typeof i.namespace === "string" ? i.namespace.trim() : "";
  if (!DNS_LABEL.test(namespace)) throw new Error(code);
  return namespace;
}
function caOf(i: Record<string, unknown>): string | undefined {
  if (i.ca === undefined || i.ca === null || i.ca === "") return undefined;
  const ca = typeof i.ca === "string" ? i.ca.trim() : "";
  if (ca.length > 16_384 || !/^-----BEGIN CERTIFICATE-----[\s\S]+-----END CERTIFICATE-----$/.test(ca)) throw new Error("kubernetes_ca_invalid");
  return ca;
}
function tokenOf(i: Record<string, unknown>): string {
  const token = secret(i.token);
  if (!token) throw new Error("credentials_required");
  return token;
}

type Descriptor = {
  label: string;
  /** Error-code prefix this provider's adapter uses. */
  prefix: string;
  /** Parses untrusted connect input into a validated base URL, secret, optional namespace and CA. */
  parse(input: Record<string, unknown>): Promise<ParsedBatchInput>;
  /** Read-only inventory client used by the Agent observation tools (older providers) or the adapter. */
  client(baseUrl: string, token: string, namespace?: string, ca?: string): BatchClient;
  /** The shared job/run/action adapter. Without `guard`, every write refuses. */
  scheduler(input: ParsedBatchInput, guard?: WriteGuard, transport?: SchedulerTransport): SchedulerAdapter;
  /** A bounded read proving the credential works; returns an inventory count. */
  probe(input: ParsedBatchInput): Promise<number>;
};

const listCount = async (s: SchedulerAdapter) => (await s.listJobs()).length;

export const BATCH_DESCRIPTORS: Readonly<Record<BatchProvider, Descriptor>> = Object.freeze({
  prefect: {
    label: "Prefect", prefix: "prefect",
    async parse(i) { return { baseUrl: await validatePrefectApiUrl(String(i.baseUrl ?? "").trim()), token: tokenOf(i) }; },
    client: (baseUrl, token) => new PrefectClient(baseUrl, { authMode: "api_key", apiKey: token }),
    scheduler: (i, guard, t) => new PrefectScheduler(i.baseUrl, i.token, t ?? httpsTransport(), guard),
    async probe(i) { return (await new PrefectClient(i.baseUrl, { authMode: "api_key", apiKey: i.token }).listFlows()).length; },
  },
  dagster: {
    label: "Dagster", prefix: "dagster",
    async parse(i) { return { baseUrl: await validateDagsterBaseUrl(String(i.baseUrl ?? "").trim()), token: tokenOf(i) }; },
    client: (baseUrl, token) => new DagsterClient(baseUrl, { authMode: "api_token", token }),
    scheduler: (i, guard, t) => new DagsterScheduler(i.baseUrl, i.token, t ?? httpsTransport(), guard),
    async probe(i) { return (await new DagsterClient(i.baseUrl, { authMode: "api_token", token: i.token }).listJobs()).length; },
  },
  argo_workflows: {
    label: "Argo Workflows", prefix: "argo",
    async parse(i) {
      const token = tokenOf(i); const namespace = namespaceOf(i, "argo_namespace_invalid");
      return { baseUrl: await validateArgoBaseUrl(String(i.baseUrl ?? "").trim()), token, namespace };
    },
    client: (baseUrl, token, namespace) => new ArgoWorkflowsClient(baseUrl, namespace ?? "", { authMode: "bearer", token }),
    scheduler: (i, guard, t) => new ArgoScheduler(i.baseUrl, i.namespace ?? "", i.token, t ?? httpsTransport(), guard),
    async probe(i) { return (await new ArgoWorkflowsClient(i.baseUrl, i.namespace ?? "", { authMode: "bearer", token: i.token }).listTemplates()).length; },
  },
  control_m: {
    label: "Control-M", prefix: "controlm",
    // Self-hosted `https://host:8443/automation-api` or Helix Control-M `https://<tenant>-aapi.<region>.controlm.com/automation-api`.
    async parse(i) { return { baseUrl: await validateSchedulerUrl(String(i.baseUrl ?? "").trim(), "controlm", /^\/automation-api\/?$/, resolveHost), token: tokenOf(i) }; },
    client: (baseUrl, token) => new ControlMScheduler(baseUrl, token, httpsTransport()),
    scheduler: (i, guard, t) => new ControlMScheduler(i.baseUrl, i.token, t ?? httpsTransport(), guard),
    async probe(i) { return listCount(new ControlMScheduler(i.baseUrl, i.token, httpsTransport())); },
  },
  databricks: {
    label: "Databricks Jobs", prefix: "databricks",
    // Workspace URL only (no path), e.g. https://dbc-1234.cloud.databricks.com or https://adb-123.4.azuredatabricks.net.
    async parse(i) { return { baseUrl: await validateSchedulerUrl(String(i.baseUrl ?? "").trim(), "databricks", /^\/?$/, resolveHost), token: tokenOf(i) }; },
    client: (baseUrl, token) => new DatabricksScheduler(baseUrl, token, httpsTransport()),
    scheduler: (i, guard, t) => new DatabricksScheduler(i.baseUrl, i.token, t ?? httpsTransport(), guard),
    async probe(i) { return listCount(new DatabricksScheduler(i.baseUrl, i.token, httpsTransport())); },
  },
  kubernetes_cronjobs: {
    label: "Kubernetes CronJobs", prefix: "kubernetes",
    // API server origin (no path). A CA bundle is optional for servers whose certificate is not publicly trusted.
    async parse(i) {
      const token = tokenOf(i); const namespace = namespaceOf(i, "kubernetes_namespace_invalid"); const ca = caOf(i);
      return { baseUrl: await validateSchedulerUrl(String(i.baseUrl ?? "").trim(), "kubernetes", /^\/?$/, resolveHost), token, namespace, ...(ca ? { ca } : {}) };
    },
    client: (baseUrl, token, namespace, ca) => new KubernetesCronJobScheduler(baseUrl, namespace ?? "", token, httpsTransport({ ca })),
    scheduler: (i, guard, t) => new KubernetesCronJobScheduler(i.baseUrl, i.namespace ?? "", i.token, t ?? httpsTransport({ ca: i.ca }), guard),
    async probe(i) { return listCount(new KubernetesCronJobScheduler(i.baseUrl, i.namespace ?? "", i.token, httpsTransport({ ca: i.ca }))); },
  },
});

/** Error codes safe to return to the desktop; anything else collapses to a generic code. */
export function publicBatchError(provider: BatchProvider, error: unknown): string {
  const code = error instanceof Error ? error.message.split(":")[0] : "";
  const prefix = `${BATCH_DESCRIPTORS[provider].prefix}_`;
  if (code === "credentials_required" || code === "scheduler_private_host_blocked" || code === "scheduler_timeout" || code === "scheduler_unreachable") return code;
  return code.startsWith(prefix) && /^[a-z_]{3,60}$/.test(code) ? code : `${provider}_connection_failed`;
}
