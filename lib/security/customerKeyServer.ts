import "server-only";
import { randomUUID } from "node:crypto";
import { prisma } from "@/lib/db";
import { signDeployToken } from "@/lib/credentials/credentialSigner";
import { issuerUrl, TOKEN_TTL_SECONDS } from "@/lib/credentials/deployToken";
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";
import { secretContext } from "@/lib/releaseops/releaseSecrets";
import { secretPendingContext } from "@/lib/secrets/secretsKernel";
import { byokEncryptionContext, isByokProvider } from "@/lib/ai/workspaceByokPolicy";
import { connectorCredentialContext } from "@/lib/integrations/connectorMarketplace/connectorCredentialContext";
import { connectionCredentialContext, type TenantCredentialProvider } from "@/lib/integrations/tenantAuthorization";
import { SIGNAL_PROVIDERS } from "@/lib/integrations/signals/signalProviders";
import { BATCH_PROVIDERS } from "@/lib/integrations/batch/batchProviders";
import { connectionVaultContext } from "@/lib/externalGates/gateConnectionContext";
import { incidentWebhookContext } from "@/lib/incidents/incidentWebhookContext";
import { gcpAccountContext } from "@/lib/cloud/gcp/guided/accountContext";
import { cloudCredentialContext } from "@/lib/cloud/aws/enrollment/policy";
import { azureCredentialContext } from "@/lib/cloud/azure/enrollment/policy";
import { azureDelegatedContext } from "@/lib/cloud/azure/guided/delegatedContext";
import { auditStreamTokenContext, isSealedAuditStreamToken } from "@/lib/audit/auditStreamTokenContext";
import { decryptField } from "@/lib/security/fieldEncryption";
import { isSealedWebhookSecret, webhookSecretContext } from "@/lib/webhooks/webhookSecretContext";
import { hostingDatabasePasswordContext, isSealedHostingDatabasePassword } from "@/lib/hosting/hostingDatabasePasswordContext";
import { HOSTING_DESTINATION_KEYS, hostingDestinationContext, isSealedHostingDestination, type HostingDestinationColumn } from "@/lib/hosting/hostingDestinationContext";

/**
 * Built-in integrations whose stored credential is sealed with the customer key. Only add a provider once
 * every place that reads or writes its credential goes through encryptSecretValue/decryptSecretValue
 * (customerKey.test.ts lists those files); a reader still calling decryptScopedCredential cannot open a v4 value.
 */
export const CUSTOMER_KEY_CONNECTION_PROVIDERS: readonly TenantCredentialProvider[] = [...SIGNAL_PROVIDERS, ...BATCH_PROVIDERS, "airflow", "forgejo", "linear", "teams", "slack", "jira", "servicenow", "outlook", "gitlab"];
/**
 * Cloud account connections whose stored credential is sealed with the customer key. Same rule as above: list a
 * provider only once every read and write of its CloudAccountCredential goes through the helpers.
 */
export const CUSTOMER_KEY_CLOUD_PROVIDERS = ["gcp", "aws", "azure"] as const;
const cloudAccountContext = (org: string, provider: string, id: string, version: number): string | null =>
  provider === "gcp" ? gcpAccountContext(org, id, version)
  : provider === "aws" || provider === "azure" ? (provider === "aws" ? cloudCredentialContext : azureCredentialContext)({ organizationId: org, accountId: id, version })
  : null;
/** Azure has two kinds of connection: a service principal (context above) or a guided sign-in (this one). */
const cloudAccountAlternateContext = (org: string, provider: string, id: string, version: number): string | undefined =>
  provider === "azure" ? azureDelegatedContext(org, id, version) : undefined;
import { decryptScopedCredential, encryptScopedCredential } from "./credentialVault";
import {
  accountIdOfRole, amzDate, customerKeyPolicies, customerKeySubject, dataKeyId, DATA_KEY_CACHE_MS, decryptWithDataKey,
  encryptWithDataKey, envelopeKeyId, isCustomerKeyEnvelope, kmsEncryptionContext, signV4, validateCustomerKeyInput,
  type CustomerKeyInput, type CustomerKeyInputError, type CustomerKeyView, type SigV4Credentials,
} from "./customerKey";
import { cleanKeyUseError, cleanRequestId, KEY_USE_LIST_LIMIT, KEY_USE_RETENTION_DAYS, type KeyUse, type KeyUseOperation } from "./customerKeyUse";

/* eslint-disable @typescript-eslint/no-explicit-any */
type Db = any;
// Resolved on use, not at import: modules that only import the helpers (and
// tests that mock the database lazily) must not touch the client at load time.
const db: Db = new Proxy({}, {
  get: (_target, key) => {
    const client = prisma as unknown as Db;
    const value = client[key];
    return typeof value === "function" ? value.bind(client) : value;
  },
});
const TIMEOUT_MS = 10_000;
const UNREACHABLE_ALERT_MS = 24 * 3600_000;

export interface CustomerKeyDeps {
  fetchImpl: typeof fetch;
  sign: (claims: object) => Promise<string | null>;
  now: () => Date;
}
const defaultDeps: CustomerKeyDeps = { fetchImpl: fetch, sign: signDeployToken, now: () => new Date() };

/** Setting up a key writes v4 envelopes, which builds before this one can't read; off until a reading release is live. */
export function customerKeysEnabled(env: Record<string, string | undefined> = process.env): boolean {
  return env.V19_CUSTOMER_KEYS?.trim().toLowerCase() === "on";
}

interface KeyRow { organizationId: string; region: string; roleArn: string; keyArn: string; wrappedDataKey: string; dataKeyId: string; status: string; lastUsedAt: Date | null; lastError: string | null; lastErrorAt: Date | null }

// ---- AWS calls ----

async function call(fetchImpl: typeof fetch, url: string, init: RequestInit): Promise<{ status: number | null; text: string; timedOut: boolean; requestId: string | null }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const res = await fetchImpl(url, { ...init, redirect: "manual", signal: controller.signal });
    return { status: res.status, text: await res.text().catch(() => ""), timedOut: false, requestId: cleanRequestId(res.headers?.get?.("x-amzn-requestid")) };
  } catch (err) {
    return { status: null, text: "", timedOut: err instanceof Error && err.name === "AbortError", requestId: null };
  } finally { clearTimeout(timer); }
}
const failure = (stage: string, r: { status: number | null; timedOut: boolean; text?: string }) => {
  let code = "";
  try { const t = JSON.parse(r.text ?? "") as { __type?: unknown }; if (typeof t.__type === "string") code = `_${t.__type.split("#").pop()!.replace(/[^A-Za-z]/g, "")}`; } catch { /* not JSON */ }
  return `${stage}_${r.timedOut ? "timeout" : r.status === null ? "network_error" : `http_${r.status}`}${code}`.slice(0, 120);
};
const ok2xx = (r: { status: number | null }) => r.status !== null && r.status >= 200 && r.status < 300;
class KeyError extends Error {
  constructor(message: string, readonly requestId: string | null = null) { super(message); }
}

async function assumeRole(org: string, k: CustomerKeyInput, deps: CustomerKeyDeps): Promise<SigV4Credentials> {
  const iat = Math.floor(deps.now().getTime() / 1000);
  let token: string | null = null;
  try { token = await deps.sign({ iss: issuerUrl(), sub: customerKeySubject(org), aud: "sts.amazonaws.com", iat, nbf: iat - 5, exp: iat + TOKEN_TTL_SECONDS, jti: randomUUID(), v19_org: org }); } catch { token = null; }
  if (!token) throw new KeyError("issuer_not_configured");
  const q = new URLSearchParams({ Action: "AssumeRoleWithWebIdentity", Version: "2011-06-15", RoleArn: k.roleArn, RoleSessionName: "v19-customer-key", WebIdentityToken: token, DurationSeconds: "900" });
  const sts = await call(deps.fetchImpl, `https://sts.${k.region}.amazonaws.com/`, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: q.toString() });
  if (!ok2xx(sts)) throw new KeyError(failure("aws_sts", sts));
  const pick = (tag: string) => sts.text.match(new RegExp(`<${tag}>([^<]+)</${tag}>`))?.[1];
  const creds = { accessKeyId: pick("AccessKeyId") ?? "", secretAccessKey: pick("SecretAccessKey") ?? "", sessionToken: pick("SessionToken") ?? "" };
  if (!creds.accessKeyId || !creds.secretAccessKey || !creds.sessionToken) throw new KeyError("aws_sts_unreadable");
  return creds;
}

async function kms(target: "GenerateDataKey" | "Decrypt", payload: object, k: CustomerKeyInput, creds: SigV4Credentials, deps: CustomerKeyDeps): Promise<{ out: Record<string, unknown>; requestId: string | null }> {
  const host = `kms.${k.region}.amazonaws.com`;
  const body = JSON.stringify(payload);
  const headers = signV4({ method: "POST", host, path: "/", headers: { "content-type": "application/x-amz-json-1.1", "x-amz-target": `TrentService.${target}` }, body, region: k.region, service: "kms", credentials: creds, amzDate: amzDate(deps.now()) });
  delete headers.host;
  const r = await call(deps.fetchImpl, `https://${host}/`, { method: "POST", headers, body });
  if (!ok2xx(r)) throw new KeyError(failure(`kms_${target === "Decrypt" ? "decrypt" : "generate"}`, r), r.requestId);
  try { return { out: JSON.parse(r.text) as Record<string, unknown>, requestId: r.requestId }; } catch { throw new KeyError("kms_unreadable", r.requestId); }
}

/** Records one call to the customer's key as V19 saw it (round 27). Best-effort: a failed write never blocks the call. */
async function recordKeyUse(org: string, keyArn: string, operation: KeyUseOperation, outcome: "ok" | "failed", error: string | null, awsRequestId: string | null, now: Date): Promise<void> {
  try {
    await db.workspaceCustomerKeyUse.create({ data: { organizationId: org, keyArn, operation, outcome, error: cleanKeyUseError(error), awsRequestId: cleanRequestId(awsRequestId), at: now } });
    await db.workspaceCustomerKeyUse.deleteMany({ where: { organizationId: org, at: { lt: new Date(now.getTime() - KEY_USE_RETENTION_DAYS * 24 * 3600_000) } } });
  } catch { /* best-effort */ }
}

/** Runs one KMS operation (with its role sign-in) and records the outcome, success or failure. */
async function usingKey<T>(org: string, k: CustomerKeyInput, operation: KeyUseOperation, deps: CustomerKeyDeps, run: () => Promise<{ value: T; requestId: string | null }>, seen?: (requestId: string | null) => void): Promise<T> {
  try {
    const { value, requestId } = await run();
    seen?.(requestId);
    await recordKeyUse(org, k.keyArn, operation, "ok", null, requestId, deps.now());
    return value;
  } catch (e) {
    seen?.(e instanceof KeyError ? e.requestId : null);
    await recordKeyUse(org, k.keyArn, operation, "failed", e instanceof KeyError ? e.message : "kms_failed", e instanceof KeyError ? e.requestId : null, deps.now());
    throw e;
  }
}

async function generateDataKey(org: string, k: CustomerKeyInput, deps: CustomerKeyDeps): Promise<{ plain: Uint8Array; wrapped: string }> {
  return usingKey(org, k, "generate", deps, async () => {
    const creds = await assumeRole(org, k, deps);
    const { out, requestId } = await kms("GenerateDataKey", { KeyId: k.keyArn, KeySpec: "AES_256", EncryptionContext: kmsEncryptionContext(org) }, k, creds, deps);
    const plain = typeof out.Plaintext === "string" ? Buffer.from(out.Plaintext, "base64") : null;
    const wrapped = typeof out.CiphertextBlob === "string" ? out.CiphertextBlob : null;
    if (!plain || plain.length !== 32 || !wrapped) throw new KeyError("kms_generate_unreadable", requestId);
    return { value: { plain: new Uint8Array(plain), wrapped }, requestId };
  });
}

async function unwrapDataKey(org: string, k: CustomerKeyInput, wrapped: string, deps: CustomerKeyDeps, seen?: (requestId: string | null) => void): Promise<Uint8Array> {
  return usingKey(org, k, "decrypt", deps, async () => {
    const creds = await assumeRole(org, k, deps);
    const { out, requestId } = await kms("Decrypt", { CiphertextBlob: wrapped, KeyId: k.keyArn, EncryptionContext: kmsEncryptionContext(org) }, k, creds, deps);
    const plain = typeof out.Plaintext === "string" ? Buffer.from(out.Plaintext, "base64") : null;
    if (!plain || plain.length !== 32) throw new KeyError("kms_decrypt_unreadable", requestId);
    return { value: new Uint8Array(plain), requestId };
  }, seen);
}

// ---- Data key cache (in memory only, 5 minutes) ----

const cache = new Map<string, { key: Uint8Array; until: number }>();
export function forgetCachedDataKeys(): void { cache.clear(); }

async function audit(org: string, kind: string, summary: string, actorUserId: string | null, detail: Record<string, unknown>): Promise<void> {
  await appendAuditEvent(prisma as unknown as AuditEventRepo, { organizationId: org, kind, subjectKind: "customer_key", subjectId: org, summary, actorUserId, detailJson: detail }).catch(() => false);
}

/** The workspace's data key, unwrapped by the customer's KMS. Records reachability; alerts at most once a day. */
async function dataKeyFor(row: KeyRow, deps: CustomerKeyDeps, seen?: (requestId: string | null) => void): Promise<Uint8Array> {
  const cacheKey = `${row.organizationId}:${row.dataKeyId}`;
  const hit = cache.get(cacheKey);
  const now = deps.now();
  if (hit && hit.until > now.getTime() && !seen) return hit.key;
  const wasUnreachable = row.status === "unreachable";
  try {
    const key = await unwrapDataKey(row.organizationId, row, row.wrappedDataKey, deps, seen);
    cache.set(cacheKey, { key, until: now.getTime() + DATA_KEY_CACHE_MS });
    await db.workspaceCustomerKey.updateMany({ where: { organizationId: row.organizationId }, data: { status: "active", lastUsedAt: now } }).catch(() => undefined);
    if (wasUnreachable) await audit(row.organizationId, "customer_key.reachable_again", "V19 can reach the workspace's own encryption key again", null, { keyArn: row.keyArn });
    return key;
  } catch (e) {
    cache.delete(cacheKey);
    const error = e instanceof KeyError ? e.message : "kms_failed";
    const alert = !row.lastErrorAt || now.getTime() - row.lastErrorAt.getTime() > UNREACHABLE_ALERT_MS;
    await db.workspaceCustomerKey.updateMany({ where: { organizationId: row.organizationId }, data: { status: "unreachable", lastError: error, ...(alert ? { lastErrorAt: now } : {}) } }).catch(() => undefined);
    if (alert) await audit(row.organizationId, "customer_key.unreachable", "V19 could not reach the workspace's own encryption key; secrets can't be read until access is back", null, { keyArn: row.keyArn, error });
    throw new Error(`customer_key_unreachable:${error}`);
  }
}

async function keyRow(org: string): Promise<KeyRow | null> {
  return db.workspaceCustomerKey.findUnique({ where: { organizationId: org } });
}

// ---- What V19 Secrets calls ----

/** Encrypts a V19 Secrets value: with the workspace's own key when one is set up, else V19's keys. */
export async function encryptSecretValue(org: string, plain: string, context: string, deps: CustomerKeyDeps = defaultDeps): Promise<string> {
  const row = await keyRow(org);
  if (!row) return encryptScopedCredential(plain, context);
  return encryptWithDataKey(await dataKeyFor(row, deps), row.dataKeyId, plain, context);
}

/** Decrypts a V19 Secrets value written either way. A customer-key value needs that key to be reachable. */
export async function decryptSecretValue(org: string, value: string, context: string, deps: CustomerKeyDeps = defaultDeps): Promise<string> {
  if (!isCustomerKeyEnvelope(value)) return decryptScopedCredential(value, context);
  const row = await keyRow(org);
  if (!row) throw new Error("customer_key_removed");
  if (envelopeKeyId(value) !== row.dataKeyId) throw new Error("customer_key_mismatch");
  return decryptWithDataKey(await dataKeyFor(row, deps), value, context);
}

// ---- Every stored value of the workspace, for moving between keys ----

interface Stored { table: "releaseSecret" | "secretVersion" | "secretChangeRequest" | "workspaceProviderKey" | "workspaceMcpServer" | "tenantIntegrationConnection" | "externalGateConnection" | "auditStream" | "webhookEndpoint" | "hostingApp" | "hostingDatabase" | "workspaceIncidentWebhook" | "cloudAccountCredential"; id: string; where: Record<string, string>; field: "ciphertext" | "pendingCiphertext" | "encryptedKey" | "credentialCiphertext" | "encryptedCredential" | "tokenEncrypted" | "secret" | "hostingJson" | "passwordCiphertext" | "encryptedSecret" | "encryptedConfiguration"; value: string; context: string; alternateContext?: string; column?: HostingDestinationColumn; key?: string }

async function storedValues(org: string): Promise<Stored[]> {
  const [current, versions, pending, providerKeys, connectors, integrations, gateConnections, auditStreams, webhookEndpoints, hostingApps, hostingDatabases, incidentWebhooks, cloudAccounts, cloudCredentials] = await Promise.all([
    db.releaseSecret.findMany({ where: { organizationId: org }, select: { id: true, name: true, environmentId: true, ciphertext: true } }),
    db.secretVersion.findMany({ where: { organizationId: org, ciphertext: { not: null } }, select: { id: true, name: true, environmentId: true, ciphertext: true } }),
    db.secretChangeRequest.findMany({ where: { organizationId: org, pendingCiphertext: { not: null } }, select: { id: true, pendingCiphertext: true } }),
    db.workspaceProviderKey.findMany({ where: { organizationId: org }, select: { provider: true, encryptedKey: true } }),
    db.workspaceMcpServer.findMany({ where: { organizationId: org, credentialCiphertext: { not: null } }, select: { id: true, credentialCiphertext: true } }),
    db.tenantIntegrationConnection.findMany({ where: { organizationId: org, provider: { in: [...CUSTOMER_KEY_CONNECTION_PROVIDERS] }, encryptedCredential: { not: "" } }, select: { id: true, provider: true, encryptedCredential: true } }),
    db.externalGateConnection.findMany({ where: { organizationId: org, revokedAt: null }, select: { id: true, provider: true, baseUrl: true, tokenEncrypted: true } }),
    db.auditStream.findMany({ where: { organizationId: org, tokenEncrypted: { not: null } }, select: { id: true, name: true, tokenEncrypted: true } }),
    db.webhookEndpoint.findMany({ where: { organizationId: org, revokedAt: null }, select: { id: true, secret: true } }),
    db.hostingApp.findMany({ where: { organizationId: org }, select: { id: true, alerts: true, logDrain: true } }),
    db.hostingDatabase.findMany({ where: { organizationId: org, status: { not: "removed" } }, select: { id: true, slug: true, passwordCiphertext: true } }),
    db.workspaceIncidentWebhook.findMany({ where: { organizationId: org, revokedAt: null }, select: { id: true, encryptedSecret: true } }),
    db.cloudAccount.findMany({ where: { organizationId: org, provider: { in: [...CUSTOMER_KEY_CLOUD_PROVIDERS] } }, select: { id: true, provider: true } }),
    db.cloudAccountCredential.findMany({ where: { organizationId: org, revokedAt: null, encryptedConfiguration: { not: "" } }, select: { id: true, version: true, encryptedConfiguration: true } }),
  ]);
  const cloudProvider = new Map<string, string>(cloudAccounts.map((a: any) => [a.id, a.provider]));
  return [
    ...current.map((r: any) => ({ table: "releaseSecret" as const, id: r.id, where: { id: r.id }, field: "ciphertext" as const, value: r.ciphertext, context: secretContext(org, r.name, r.environmentId) })),
    ...versions.map((r: any) => ({ table: "secretVersion" as const, id: r.id, where: { id: r.id }, field: "ciphertext" as const, value: r.ciphertext, context: secretContext(org, r.name, r.environmentId) })),
    ...pending.map((r: any) => ({ table: "secretChangeRequest" as const, id: r.id, where: { id: r.id }, field: "pendingCiphertext" as const, value: r.pendingCiphertext, context: secretPendingContext(org, r.id) })),
    ...providerKeys.filter((r: any) => isByokProvider(r.provider)).map((r: any) => ({ table: "workspaceProviderKey" as const, id: r.provider, where: { organizationId: org, provider: r.provider }, field: "encryptedKey" as const, value: r.encryptedKey, context: byokEncryptionContext(org, r.provider) })),
    ...connectors.map((r: any) => ({ table: "workspaceMcpServer" as const, id: r.id, where: { id: r.id, organizationId: org }, field: "credentialCiphertext" as const, value: r.credentialCiphertext, context: connectorCredentialContext(org, r.id) })),
    ...integrations.map((r: any) => ({ table: "tenantIntegrationConnection" as const, id: r.id, where: { id: r.id, organizationId: org }, field: "encryptedCredential" as const, value: r.encryptedCredential, context: connectionCredentialContext({ organizationId: org, provider: r.provider, connectionId: r.id }) })),
    ...gateConnections.map((r: any) => ({ table: "externalGateConnection" as const, id: r.id, where: { id: r.id, organizationId: org }, field: "tokenEncrypted" as const, value: r.tokenEncrypted, context: connectionVaultContext(org, r.provider, r.baseUrl) })),
    ...auditStreams.map((r: any) => ({ table: "auditStream" as const, id: r.id, where: { id: r.id, organizationId: org }, field: "tokenEncrypted" as const, value: r.tokenEncrypted, context: auditStreamTokenContext(org, r.name) })),
    ...webhookEndpoints.filter((r: any) => r.secret).map((r: any) => ({ table: "webhookEndpoint" as const, id: r.id, where: { id: r.id, organizationId: org }, field: "secret" as const, value: r.secret, context: webhookSecretContext(org) })),
    ...hostingApps.flatMap((r: any) => hostingDestinations(org, r)),
    ...hostingDatabases.filter((r: any) => r.passwordCiphertext).map((r: any) => ({ table: "hostingDatabase" as const, id: r.id, where: { id: r.id, organizationId: org }, field: "passwordCiphertext" as const, value: r.passwordCiphertext, context: hostingDatabasePasswordContext(org, r.slug) })),
    ...incidentWebhooks.filter((r: any) => r.encryptedSecret).map((r: any) => ({ table: "workspaceIncidentWebhook" as const, id: r.id, where: { id: r.id, organizationId: org }, field: "encryptedSecret" as const, value: r.encryptedSecret, context: incidentWebhookContext(org, r.id) })),
    ...cloudCredentials.flatMap((r: any) => {
      const context = cloudProvider.has(r.id) ? cloudAccountContext(org, cloudProvider.get(r.id)!, r.id, r.version) : null;
      const alternateContext = cloudProvider.has(r.id) ? cloudAccountAlternateContext(org, cloudProvider.get(r.id)!, r.id, r.version) : undefined;
      return context ? [{ table: "cloudAccountCredential" as const, id: r.id, where: { id: r.id, organizationId: org }, field: "encryptedConfiguration" as const, value: r.encryptedConfiguration, context, ...(alternateContext ? { alternateContext } : {}) }] : [];
    }),
  ];
}

/** Hosting alert and log drain destinations live inside the app's JSON settings, one value per setting. */
function hostingDestinations(org: string, row: { id: string; alerts: unknown; logDrain: unknown }): Stored[] {
  const out: Stored[] = [];
  for (const column of ["alerts", "logDrain"] as const) {
    const json = row[column];
    if (!json || typeof json !== "object" || Array.isArray(json)) continue;
    for (const key of HOSTING_DESTINATION_KEYS[column]) {
      const value = (json as Record<string, unknown>)[key];
      if (typeof value === "string" && value) out.push({ table: "hostingApp", id: row.id, where: { id: row.id, organizationId: org }, field: "hostingJson", value, context: hostingDestinationContext(org, row.id, column, key), column, key });
    }
  }
  return out;
}

/** Replaces one value inside an app's JSON settings, compare-and-swap on the value and on updatedAt so a concurrent save is never overwritten. */
async function swapHostingValue(s: Stored, next: (json: Record<string, unknown>) => Record<string, unknown>): Promise<boolean> {
  const column = s.column!;
  const row = await db.hostingApp.findFirst({ where: s.where, select: { [column]: true, updatedAt: true } });
  const json = row?.[column];
  if (!json || typeof json !== "object" || Array.isArray(json) || json[s.key!] !== s.value) return false;
  const r = await db.hostingApp.updateMany({ where: { ...s.where, updatedAt: row.updatedAt }, data: { [column]: next({ ...json }) } });
  return r.count === 1;
}

/** Reads a value still on V19's keys. Audit stream tokens before round 18 and webhook signing secrets before round 19 use the plain field key (or, for the oldest webhooks, plain text). */
function readV19Value(s: Stored): string {
  if (s.table === "auditStream" && !isSealedAuditStreamToken(s.value)) return decryptField(s.value);
  if (s.table === "webhookEndpoint" && !isSealedWebhookSecret(s.value)) return decryptField(s.value);
  if (s.table === "hostingApp" && !isSealedHostingDestination(s.value)) return decryptField(s.value);
  if (s.table === "hostingDatabase" && !isSealedHostingDatabasePassword(s.value)) return decryptField(s.value);
  return decryptScopedCredential(s.value, s.context);
}

/** Re-encrypts every value with `encrypt`, compare-and-swap per row. Returns counts; never throws. */
export async function moveValues(org: string, read: (s: Stored) => Promise<string>, write: (plain: string, s: Stored) => Promise<string>, needsMove: (s: Stored) => boolean): Promise<{ moved: number; failed: number }> {
  let moved = 0; let failed = 0;
  for (const s of await storedValues(org)) {
    if (!needsMove(s)) continue;
    try {
      // A value with two possible contexts (Azure) is written back under the one that opened it.
      let target = s; let plain: string;
      try { plain = await read(s); } catch (e) { if (!s.alternateContext) throw e; target = { ...s, context: s.alternateContext }; plain = await read(target); }
      const next = await write(plain, target);
      if (s.table === "hostingApp") { if (await swapHostingValue(s, (json) => ({ ...json, [s.key!]: next }))) moved++; continue; }
      const r = await db[s.table].updateMany({ where: { ...s.where, [s.field]: s.value }, data: { [s.field]: next } });
      if (r.count === 1) moved++;
    } catch { failed++; }
  }
  return { moved, failed };
}

// ---- Owner actions ----

export type SaveError = CustomerKeyInputError | "owner_required" | "not_available" | "already_configured" | "key_check_failed";

export async function saveCustomerKey(input: { organizationId: string; role: string; userId: string; raw: { region?: unknown; roleArn?: unknown; keyArn?: unknown } }, deps: CustomerKeyDeps = defaultDeps): Promise<{ ok: true; moved: number; failed: number } | { ok: false; error: SaveError; detail?: string }> {
  if (input.role !== "owner") return { ok: false, error: "owner_required" };
  if (!customerKeysEnabled()) return { ok: false, error: "not_available" };
  const v = validateCustomerKeyInput(input.raw);
  if (!v.ok) return { ok: false, error: v.error };
  const org = input.organizationId;
  if (await keyRow(org)) return { ok: false, error: "already_configured" };
  let generated: { plain: Uint8Array; wrapped: string };
  try {
    generated = await generateDataKey(org, v.value, deps);
    // Prove the round trip before anything depends on it: the key must give the same data key back.
    const back = await unwrapDataKey(org, v.value, generated.wrapped, deps);
    if (Buffer.compare(Buffer.from(back), Buffer.from(generated.plain)) !== 0) throw new KeyError("kms_round_trip_mismatch");
  } catch (e) {
    return { ok: false, error: "key_check_failed", detail: e instanceof KeyError ? e.message : "kms_failed" };
  }
  const id = dataKeyId(generated.wrapped);
  const now = deps.now();
  await db.workspaceCustomerKey.create({ data: { organizationId: org, region: v.value.region, roleArn: v.value.roleArn, keyArn: v.value.keyArn, wrappedDataKey: generated.wrapped, dataKeyId: id, status: "active", lastUsedAt: now, createdBy: input.userId } });
  cache.set(`${org}:${id}`, { key: generated.plain, until: now.getTime() + DATA_KEY_CACHE_MS });
  const r = await moveValues(org, async (s) => readV19Value(s), async (plain, s) => encryptWithDataKey(generated.plain, id, plain, s.context), (s) => !isCustomerKeyEnvelope(s.value));
  await audit(org, "customer_key.configured", `Secrets now encrypted with the workspace's own AWS KMS key (${r.moved} values moved${r.failed ? `, ${r.failed} could not be moved` : ""})`, input.userId, { keyArn: v.value.keyArn, roleArn: v.value.roleArn, region: v.value.region, moved: r.moved, failed: r.failed });
  return { ok: true, ...r };
}

export type RemoveError = "owner_required" | "nothing_configured" | "key_unreachable" | "values_not_moved";

/**
 * Moves every value back to V19's own keys, then forgets the customer key. Refused while the key can't be
 * reached, unless `abandon` is set: then values only that key can open are deleted and named in the audit.
 */
export async function removeCustomerKey(input: { organizationId: string; role: string; userId: string; abandon?: boolean }, deps: CustomerKeyDeps = defaultDeps): Promise<{ ok: true; moved: number; lost: number } | { ok: false; error: RemoveError; detail?: string }> {
  if (input.role !== "owner") return { ok: false, error: "owner_required" };
  const org = input.organizationId;
  const row = await keyRow(org);
  if (!row) return { ok: false, error: "nothing_configured" };
  let key: Uint8Array | null = null;
  try { key = await dataKeyFor(row, deps); } catch (e) {
    if (!input.abandon) return { ok: false, error: "key_unreachable", detail: e instanceof Error ? e.message.replace(/^customer_key_unreachable:/, "") : undefined };
  }
  let moved = 0; let lost = 0;
  if (key) {
    const k = key;
    const r = await moveValues(org, async (s) => decryptWithDataKey(k, s.value, s.context), async (plain, s) => encryptScopedCredential(plain, s.context), (s) => isCustomerKeyEnvelope(s.value));
    if (r.failed) return { ok: false, error: "values_not_moved", detail: `${r.failed}` };
    moved = r.moved;
  } else {
    // Abandoned: the values can never be read again. Remove them so nothing pretends they still work.
    for (const s of await storedValues(org)) {
      if (!isCustomerKeyEnvelope(s.value)) continue;
      if (s.table === "releaseSecret" || s.table === "workspaceProviderKey") await db[s.table].deleteMany({ where: s.where }).catch(() => undefined);
      else if (s.table === "workspaceMcpServer") await db.workspaceMcpServer.updateMany({ where: s.where, data: { credentialCiphertext: null, enabled: false, lastCheckOutcome: "sign_in_lost", lastCheckDetail: "Its sign-in was encrypted with a key that was abandoned. Connect it again." } }).catch(() => undefined);
      else if (s.table === "tenantIntegrationConnection") await db.tenantIntegrationConnection.updateMany({ where: s.where, data: { encryptedCredential: "", status: "needs_attention" } }).catch(() => undefined);
      else if (s.table === "webhookEndpoint") await db.webhookEndpoint.updateMany({ where: s.where, data: { revokedAt: new Date(), revokedReason: "signing_secret_lost: its signing secret was encrypted with a key that was abandoned. Add the endpoint again." } }).catch(() => undefined);
      else if (s.table === "auditStream") await db.auditStream.updateMany({ where: s.where, data: { tokenEncrypted: null, enabled: false, lastError: "token_lost: its token was encrypted with a key that was abandoned. Save the token again." } }).catch(() => undefined);
      else if (s.table === "hostingApp") await swapHostingValue(s, (json) => s.column === "logDrain"
        ? { ...json, url: null, secret: null, lastOk: false, lastError: "Its address was encrypted with a key that was abandoned. Save the log drain again.", lastAt: new Date().toISOString() }
        : { ...json, [s.key!]: null, ...(s.key === "webhookSecret" || s.key === "webhookUrl" ? { webhookUrl: null, webhookSecret: null } : {}) }).catch(() => undefined);
      else if (s.table === "hostingDatabase") await db.hostingDatabase.updateMany({ where: s.where, data: { reason: "password_lost: its password was encrypted with a key that was abandoned, so V19 can no longer hand it to the server or linked apps. Restore a backup into a new database, then remove this one." } }).catch(() => undefined);
      else if (s.table === "cloudAccountCredential") await db.cloudAccountCredential.updateMany({ where: s.where, data: { revokedAt: new Date(), encryptedConfiguration: "" } }).catch(() => undefined);
      else if (s.table === "externalGateConnection" || s.table === "workspaceIncidentWebhook") await db[s.table].updateMany({ where: s.where, data: { revokedAt: new Date() } }).catch(() => undefined);
      else await db[s.table].updateMany({ where: s.where, data: { [s.field]: null } }).catch(() => undefined);
      lost++;
    }
  }
  await db.workspaceCustomerKey.deleteMany({ where: { organizationId: org } });
  forgetCachedDataKeys();
  await audit(org, "customer_key.removed", key ? `Workspace's own encryption key removed; ${moved} values moved back to V19's keys` : `Workspace's own encryption key removed while unreachable; ${lost} values that only it could open were deleted`, input.userId, { keyArn: row.keyArn, moved, lost, abandoned: !key });
  return { ok: true, moved, lost };
}

export type CheckError = "owner_or_admin_required" | "nothing_configured";
export interface KeyCheck { reachable: boolean; roundTrip: boolean; awsRequestId: string | null; error: string | null; at: string }

/**
 * "Check my key now" (round 28): asks the customer's KMS to unwrap the data key afresh (never from the 5-minute
 * cache), then seals and opens a throwaway value with it. Proof is the KMS request ID, which matches the
 * customer's CloudTrail event. Changes nothing stored; recorded in the key use log and the audit log.
 */
export async function checkCustomerKey(input: { organizationId: string; role: string; userId: string }, deps: CustomerKeyDeps = defaultDeps): Promise<{ ok: true; check: KeyCheck } | { ok: false; error: CheckError }> {
  if (input.role !== "owner" && input.role !== "admin") return { ok: false, error: "owner_or_admin_required" };
  const org = input.organizationId;
  const row = await keyRow(org);
  if (!row) return { ok: false, error: "nothing_configured" };
  let awsRequestId: string | null = null;
  let check: KeyCheck;
  try {
    const key = await dataKeyFor(row, deps, (id) => { awsRequestId = cleanRequestId(id); });
    const probe = `v19-key-check:${deps.now().toISOString()}`;
    const context = `customer_key_check:${org}`;
    let roundTrip = false;
    try { roundTrip = decryptWithDataKey(key, encryptWithDataKey(key, row.dataKeyId, probe, context), context) === probe; } catch { roundTrip = false; }
    check = { reachable: true, roundTrip, awsRequestId, error: roundTrip ? null : "round_trip_failed", at: deps.now().toISOString() };
  } catch (e) {
    check = { reachable: false, roundTrip: false, awsRequestId, error: cleanKeyUseError(e instanceof Error ? e.message.replace(/^customer_key_unreachable:/, "") : "kms_failed"), at: deps.now().toISOString() };
  }
  await audit(org, "customer_key.checked", check.reachable && check.roundTrip ? "Workspace's own encryption key checked: V19 reached it and it opened a test value" : `Workspace's own encryption key checked: it did not work (${check.error ?? "failed"})`, input.userId, { keyArn: row.keyArn, ...check });
  return { ok: true, check };
}

export async function readCustomerKey(org: string): Promise<CustomerKeyView & { available: boolean; subject: string; issuerHost: string }> {
  const row = await keyRow(org);
  const issuerHost = issuerUrl().replace(/^https:\/\//, "");
  return {
    available: customerKeysEnabled(),
    subject: customerKeySubject(org),
    issuerHost,
    configured: Boolean(row),
    status: row ? (row.status === "unreachable" ? "unreachable" : "active") : null,
    region: row?.region ?? null,
    keyArn: row?.keyArn ?? null,
    roleArn: row?.roleArn ?? null,
    lastUsedAt: row?.lastUsedAt?.toISOString() ?? null,
    lastError: row?.lastError ?? null,
    lastErrorAt: row?.lastErrorAt?.toISOString() ?? null,
  };
}

/** The workspace's recorded key use, newest first: the last 90 days, at most 50 rows. Throws when unreadable (never shown as empty). */
export async function readCustomerKeyUses(org: string, now: Date = new Date()): Promise<KeyUse[]> {
  const rows: Array<{ operation: string; outcome: string; error: string | null; awsRequestId: string | null; at: Date }> = await db.workspaceCustomerKeyUse.findMany({
    where: { organizationId: org, at: { gte: new Date(now.getTime() - KEY_USE_RETENTION_DAYS * 24 * 3600_000) } },
    orderBy: { at: "desc" }, take: KEY_USE_LIST_LIMIT,
    select: { operation: true, outcome: true, error: true, awsRequestId: true, at: true },
  });
  return rows.map((r) => ({ operation: r.operation === "generate" ? "generate" : "decrypt", outcome: r.outcome === "ok" ? "ok" : "failed", error: r.error, awsRequestId: r.awsRequestId, at: r.at.toISOString() }));
}

export function policiesFor(org: string, roleArn: string): ReturnType<typeof customerKeyPolicies> | null {
  const accountId = accountIdOfRole(roleArn);
  if (!accountId) return null;
  return customerKeyPolicies({ issuerHost: issuerUrl().replace(/^https:\/\//, ""), workspaceId: org, roleArn, accountId });
}
