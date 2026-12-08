import "server-only";

import { randomUUID } from "node:crypto";
import { PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { signDeployToken } from "@/lib/credentials/credentialSigner";
import { issuerUrl, TOKEN_TTL_SECONDS } from "@/lib/credentials/deployToken";
import type { AuditExportRow } from "./auditExport";
import { AWS_REQUEST_TIMEOUTS } from "@/lib/aws/awsRequestTimeouts";
import {
  azureBlobUrl, azureTokenRequest, gcsTokenExchangeBody, gcsUploadUrl, ndjsonBody, objectKey, streamSubject, tokenAudience,
  type AzureBlobConfig, type GcsConfig, type ObjectStreamConfig, type ObjectStreamKind, type S3Config,
} from "./auditObjectSink";

const TIMEOUT_MS = 10_000;

export type ObjectSendResult = { ok: true; key: string } | { ok: false; error: string };

export interface ObjectSinkDeps {
  fetchImpl: typeof fetch;
  sign: (claims: object) => Promise<string | null>;
  /** Writes one object to S3 with temporary credentials. Injected in tests. */
  s3Put: (input: { region: string; bucket: string; key: string; body: string; contentType?: string; credentials: { accessKeyId: string; secretAccessKey: string; sessionToken: string } }) => Promise<void>;
}

export const defaultObjectSinkDeps: ObjectSinkDeps = {
  fetchImpl: fetch,
  sign: signDeployToken,
  s3Put: async ({ region, bucket, key, body, contentType, credentials }) => {
    const client = new S3Client({ region, credentials, maxAttempts: 1, followRegionRedirects: false, ...AWS_REQUEST_TIMEOUTS });
    await client.send(new PutObjectCommand({ Bucket: bucket, Key: key, Body: body, ContentType: contentType ?? "application/x-ndjson" }));
  },
};

async function call(fetchImpl: typeof fetch, url: string, init: RequestInit): Promise<{ status: number | null; text: string; timedOut: boolean }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    // Never follow redirects: every host here is the cloud's own fixed endpoint.
    const res = await fetchImpl(url, { ...init, redirect: "manual", signal: controller.signal });
    return { status: res.status, text: await res.text().catch(() => ""), timedOut: false };
  } catch (err) {
    return { status: null, text: "", timedOut: err instanceof Error && err.name === "AbortError" };
  } finally { clearTimeout(timer); }
}
const failure = (stage: string, r: { status: number | null; timedOut: boolean }) => `${stage}_${r.timedOut ? "timeout" : r.status === null ? "network_error" : `http_${r.status}`}`;
const ok2xx = (r: { status: number | null }) => r.status !== null && r.status >= 200 && r.status < 300;

/**
 * Writes one batch as an object. The V19 token lives ten minutes and is used once; the cloud credential
 * it is traded for is used for this object only and never stored.
 */
export async function sendAuditObject(input: { kind: ObjectStreamKind; config: ObjectStreamConfig; workspaceId: string; streamName: string; rows: readonly AuditExportRow[]; now: Date }, deps: ObjectSinkDeps = defaultObjectSinkDeps): Promise<ObjectSendResult> {
  const { config, workspaceId, rows } = input;
  if (rows.length === 0) return { ok: false, error: "empty_batch" };
  return putAuditObject({ ...input, key: objectKey(config.prefix, workspaceId, rows[0]), body: ndjsonBody(workspaceId, rows), contentType: "application/x-ndjson" }, deps);
}

/**
 * Writes one object (any key and body) to an object-storage audit stream's bucket, with the same
 * short-lived federated identity as audit batches. Used by audit batches and scheduled evidence packs.
 */
export async function putAuditObject(input: { kind: ObjectStreamKind; config: ObjectStreamConfig; workspaceId: string; streamName: string; key: string; body: string; contentType: string; now: Date }, deps: ObjectSinkDeps = defaultObjectSinkDeps): Promise<ObjectSendResult> {
  const { kind, config, workspaceId, streamName, key, body, contentType, now } = input;
  const iat = Math.floor(now.getTime() / 1000);
  const claims = { iss: issuerUrl(), sub: streamSubject(workspaceId, streamName), aud: tokenAudience(kind, config), iat, nbf: iat - 5, exp: iat + TOKEN_TTL_SECONDS, jti: randomUUID(), v19_org: workspaceId, audit_stream: streamName };
  let token: string | null;
  try { token = await deps.sign(claims); } catch { token = null; }
  if (!token) return { ok: false, error: "issuer_not_configured" };

  if (kind === "s3") {
    const c = config as S3Config;
    const q = new URLSearchParams({ Action: "AssumeRoleWithWebIdentity", Version: "2011-06-15", RoleArn: c.roleArn, RoleSessionName: `v19-audit-${streamName.replace(/[^\w+=,.@-]/g, "_")}`.slice(0, 64), WebIdentityToken: token, DurationSeconds: "900" });
    const sts = await call(deps.fetchImpl, `https://sts.${c.region}.amazonaws.com/`, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: q.toString() });
    if (!ok2xx(sts)) return { ok: false, error: failure("aws_sts", sts) };
    const pick = (tag: string) => sts.text.match(new RegExp(`<${tag}>([^<]+)</${tag}>`))?.[1];
    const credentials = { accessKeyId: pick("AccessKeyId") ?? "", secretAccessKey: pick("SecretAccessKey") ?? "", sessionToken: pick("SessionToken") ?? "" };
    if (!credentials.accessKeyId || !credentials.secretAccessKey || !credentials.sessionToken) return { ok: false, error: "aws_sts_unreadable" };
    try {
      await deps.s3Put({ region: c.region, bucket: c.bucket, key, body, contentType, credentials });
    } catch (err) {
      const status = (err as { $metadata?: { httpStatusCode?: number } })?.$metadata?.httpStatusCode;
      return { ok: false, error: status ? `s3_put_http_${status}` : "s3_put_failed" };
    }
    return { ok: true, key };
  }

  if (kind === "azure_blob") {
    const c = config as AzureBlobConfig;
    const req = azureTokenRequest(c, token);
    const entra = await call(deps.fetchImpl, req.url, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: req.body });
    if (!ok2xx(entra)) return { ok: false, error: failure("azure_token", entra) };
    let accessToken: unknown;
    try { accessToken = (JSON.parse(entra.text) as { access_token?: unknown }).access_token; } catch { accessToken = undefined; }
    if (typeof accessToken !== "string" || !accessToken) return { ok: false, error: "azure_token_unreadable" };
    const put = await call(deps.fetchImpl, azureBlobUrl(c, key), { method: "PUT", headers: { Authorization: `Bearer ${accessToken}`, "x-ms-version": "2023-11-03", "x-ms-blob-type": "BlockBlob", "Content-Type": contentType }, body });
    return ok2xx(put) ? { ok: true, key } : { ok: false, error: failure("azure_blob_put", put) };
  }

  const c = config as GcsConfig;
  const sts = await call(deps.fetchImpl, "https://sts.googleapis.com/v1/token", { method: "POST", headers: { "Content-Type": "application/json" }, body: gcsTokenExchangeBody(c, token) });
  if (!ok2xx(sts)) return { ok: false, error: failure("gcp_sts", sts) };
  let accessToken: unknown;
  try { accessToken = (JSON.parse(sts.text) as { access_token?: unknown }).access_token; } catch { accessToken = undefined; }
  if (typeof accessToken !== "string" || !accessToken) return { ok: false, error: "gcp_sts_unreadable" };
  if (c.serviceAccount) {
    const imp = await call(deps.fetchImpl, `https://iamcredentials.googleapis.com/v1/projects/-/serviceAccounts/${encodeURIComponent(c.serviceAccount)}:generateAccessToken`, { method: "POST", headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" }, body: JSON.stringify({ scope: ["https://www.googleapis.com/auth/devstorage.read_write"], lifetime: "600s" }) });
    if (!ok2xx(imp)) return { ok: false, error: failure("gcp_impersonation", imp) };
    try { accessToken = (JSON.parse(imp.text) as { accessToken?: unknown }).accessToken; } catch { accessToken = undefined; }
    if (typeof accessToken !== "string" || !accessToken) return { ok: false, error: "gcp_impersonation_unreadable" };
  }
  const put = await call(deps.fetchImpl, gcsUploadUrl(c, key), { method: "POST", headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": contentType }, body });
  return ok2xx(put) ? { ok: true, key } : { ok: false, error: failure("gcs_upload", put) };
}
