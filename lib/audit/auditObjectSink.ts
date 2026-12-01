/**
 * Audit log streaming to object storage (pure): Amazon S3, Azure Blob Storage and Google Cloud Storage.
 *
 * No cloud key is stored. For every batch V19 signs a short-lived OIDC token for the stream
 * (subject `org:<workspace>:audit-stream:<name>`) and the customer's cloud trusts V19 as an identity
 * provider: an AWS role (AssumeRoleWithWebIdentity), an Azure app registration with a federated credential,
 * or a Google workload identity pool. The trust policy pins the subject, so a deployment token can't write
 * audit objects and an audit stream token can't deploy.
 *
 * Each batch is one NDJSON object named after its first event. A retry after a lost acknowledgement
 * writes the same name again with the same events (plus any that settled since), so nothing is skipped
 * and no event lands in two objects.
 */
import type { AuditExportRow } from "./auditExport";

export const OBJECT_STREAM_KINDS = ["s3", "azure_blob", "gcs"] as const;
export type ObjectStreamKind = (typeof OBJECT_STREAM_KINDS)[number];

export interface S3Config { bucket: string; region: string; roleArn: string; prefix?: string }
export interface AzureBlobConfig { account: string; container: string; tenantId: string; clientId: string; prefix?: string }
export interface GcsConfig { bucket: string; workloadIdentityProvider: string; serviceAccount?: string; prefix?: string }
export type ObjectStreamConfig = S3Config | AzureBlobConfig | GcsConfig;

/** Audience of the V19 token each cloud expects. */
export const AZURE_TOKEN_AUDIENCE = "api://AzureADTokenExchange";
export const AWS_TOKEN_AUDIENCE = "sts.amazonaws.com";

const S3_BUCKET = /^(?!xn--)(?!.*\.\.)[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/;
const AWS_REGION = /^[a-z]{2}(-gov)?-[a-z]+-\d$/;
const ROLE_ARN = /^arn:aws(-us-gov|-cn)?:iam::\d{12}:role\/[\w+=,.@/-]{1,512}$/;
const AZ_ACCOUNT = /^[a-z0-9]{3,24}$/;
const AZ_CONTAINER = /^(?!.*--)[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/;
const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const GCS_BUCKET = /^(?!goog)[a-z0-9][a-z0-9_.-]{1,61}[a-z0-9]$/;
const GCP_PROVIDER = /^\/\/iam\.googleapis\.com\/projects\/\d{1,20}\/locations\/global\/workloadIdentityPools\/[a-z0-9-]{4,32}\/providers\/[a-z0-9-]{4,32}$/;
const GCP_SA = /^[a-z][a-z0-9-]{4,28}[a-z0-9]@[a-z0-9-]{4,30}\.iam\.gserviceaccount\.com$/;
const PREFIX = /^[A-Za-z0-9!_.*'()/-]{1,200}$/;

export type ConfigResult = { ok: true; config: ObjectStreamConfig; url: string } | { ok: false; detail: string };

/** Validates a stream's storage settings and returns the destination it writes to. Fields are closed per kind. */
export function validateObjectConfig(kind: ObjectStreamKind, input: unknown): ConfigResult {
  if (typeof input !== "object" || input === null || Array.isArray(input)) return { ok: false, detail: "config is an object" };
  const c = input as Record<string, unknown>;
  const allowed = { s3: ["bucket", "region", "roleArn", "prefix"], azure_blob: ["account", "container", "tenantId", "clientId", "prefix"], gcs: ["bucket", "workloadIdentityProvider", "serviceAccount", "prefix"] }[kind];
  const extra = Object.keys(c).find((k) => !allowed.includes(k));
  if (extra) return { ok: false, detail: `config.${extra} is not used by ${kind}` };
  const str = (k: string) => (typeof c[k] === "string" ? (c[k] as string).trim() : undefined);
  const prefix = str("prefix");
  if (prefix !== undefined && (!PREFIX.test(prefix) || prefix.includes("..") || prefix.startsWith("/"))) return { ok: false, detail: "config.prefix is a relative folder: letters, digits and ! _ . * ' ( ) / -" };
  const withPrefix = prefix ? { prefix: prefix.endsWith("/") ? prefix : `${prefix}/` } : {};
  if (kind === "s3") {
    const bucket = str("bucket"), region = str("region"), roleArn = str("roleArn");
    if (!bucket || !S3_BUCKET.test(bucket)) return { ok: false, detail: "config.bucket is an S3 bucket name" };
    if (!region || !AWS_REGION.test(region) || region.startsWith("cn-")) return { ok: false, detail: "config.region is an AWS region such as us-east-1 (China regions are not supported)" };
    if (!roleArn || !ROLE_ARN.test(roleArn)) return { ok: false, detail: "config.roleArn is the ARN of the IAM role V19 assumes" };
    return { ok: true, config: { bucket, region, roleArn, ...withPrefix }, url: `https://${bucket}.s3.${region}.amazonaws.com/` };
  }
  if (kind === "azure_blob") {
    const account = str("account"), container = str("container"), tenantId = str("tenantId"), clientId = str("clientId");
    if (!account || !AZ_ACCOUNT.test(account)) return { ok: false, detail: "config.account is a storage account name (3 to 24 lowercase letters and digits)" };
    if (!container || !AZ_CONTAINER.test(container)) return { ok: false, detail: "config.container is a blob container name" };
    if (!tenantId || !GUID.test(tenantId)) return { ok: false, detail: "config.tenantId is the Microsoft Entra tenant ID" };
    if (!clientId || !GUID.test(clientId)) return { ok: false, detail: "config.clientId is the app registration's application (client) ID" };
    return { ok: true, config: { account, container, tenantId: tenantId.toLowerCase(), clientId: clientId.toLowerCase(), ...withPrefix }, url: `https://${account}.blob.core.windows.net/${container}/` };
  }
  const bucket = str("bucket"), provider = str("workloadIdentityProvider"), serviceAccount = str("serviceAccount");
  if (!bucket || !GCS_BUCKET.test(bucket)) return { ok: false, detail: "config.bucket is a Cloud Storage bucket name" };
  if (!provider || !GCP_PROVIDER.test(provider)) return { ok: false, detail: "config.workloadIdentityProvider is //iam.googleapis.com/projects/<number>/locations/global/workloadIdentityPools/<pool>/providers/<provider>" };
  if (serviceAccount !== undefined && !GCP_SA.test(serviceAccount)) return { ok: false, detail: "config.serviceAccount is a service account email" };
  return { ok: true, config: { bucket, workloadIdentityProvider: provider, ...(serviceAccount ? { serviceAccount } : {}), ...withPrefix }, url: `https://storage.googleapis.com/${bucket}/` };
}

/** The OIDC subject a stream's tokens carry. The cloud's trust policy should match it exactly. */
export function streamSubject(workspaceId: string, streamName: string): string {
  return `org:${workspaceId}:audit-stream:${streamName.replace(/[^A-Za-z0-9_.-]/g, "_")}`;
}

/** Audience for the V19 token: AWS STS, Azure's token exchange, or the Google provider's own URL. */
export function tokenAudience(kind: ObjectStreamKind, config: ObjectStreamConfig): string {
  if (kind === "s3") return AWS_TOKEN_AUDIENCE;
  if (kind === "azure_blob") return AZURE_TOKEN_AUDIENCE;
  return `https:${(config as GcsConfig).workloadIdentityProvider}`;
}

/** One object per batch, named after its first event so a retry rewrites the same object. */
export function objectKey(prefix: string | undefined, workspaceId: string, first: Pick<AuditExportRow, "id" | "occurredAt">): string {
  const iso = first.occurredAt.toISOString();
  const day = iso.slice(0, 10).replace(/-/g, "/");
  const stamp = iso.replace(/[-:]/g, "").replace(".", "");
  const id = first.id.replace(/[^A-Za-z0-9_-]/g, "_");
  return `${prefix ?? ""}v19-audit/${workspaceId}/${day}/${stamp}_${id}.ndjson`;
}

/** The batch as newline-delimited JSON, one audit event per line. */
export function ndjsonBody(workspaceId: string, rows: readonly AuditExportRow[]): string {
  return rows.map((r) => JSON.stringify({ workspace: workspaceId, id: r.id, occurredAt: r.occurredAt.toISOString(), action: r.action, outcome: r.outcome, actorKind: r.actorKind, actorUserId: r.actorUserId, entityRef: r.entityRef, correlationId: r.correlationId, source: r.source, errorCode: r.errorCode })).join("\n") + (rows.length ? "\n" : "");
}

/** The Microsoft Entra token request that trades the V19 token for a storage token. */
export function azureTokenRequest(config: AzureBlobConfig, assertion: string): { url: string; body: string } {
  const body = new URLSearchParams({ client_id: config.clientId, scope: "https://storage.azure.com/.default", grant_type: "client_credentials", client_assertion_type: "urn:ietf:params:oauth:client-assertion-type:jwt-bearer", client_assertion: assertion });
  return { url: `https://login.microsoftonline.com/${config.tenantId}/oauth2/v2.0/token`, body: body.toString() };
}

/** Google STS token exchange for the V19 token. */
export function gcsTokenExchangeBody(config: GcsConfig, subjectToken: string): string {
  return JSON.stringify({ grantType: "urn:ietf:params:oauth:grant-type:token-exchange", audience: config.workloadIdentityProvider, scope: "https://www.googleapis.com/auth/devstorage.read_write", requestedTokenType: "urn:ietf:params:oauth:token-type:access_token", subjectTokenType: "urn:ietf:params:oauth:token-type:jwt", subjectToken });
}

export function azureBlobUrl(config: AzureBlobConfig, key: string): string {
  return `https://${config.account}.blob.core.windows.net/${config.container}/${key.split("/").map(encodeURIComponent).join("/")}`;
}

export function gcsUploadUrl(config: GcsConfig, key: string): string {
  return `https://storage.googleapis.com/upload/storage/v1/b/${config.bucket}/o?uploadType=media&name=${encodeURIComponent(key)}`;
}
