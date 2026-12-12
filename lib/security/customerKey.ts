import { createHash, createHmac, hkdfSync } from "node:crypto";
import { decryptScopedWithKey, encryptScopedWithKey } from "./credentialVaultCrypto";

/**
 * Customer-managed key (data security round 7). Pure rules; the AWS calls and the database are in
 * customerKeyServer.ts.
 *
 * A workspace owner points V19 at a key in their own AWS KMS. V19 asks that key for one 256-bit data key
 * (GenerateDataKey) and keeps only the wrapped copy KMS returns. Every V19 Secrets value of the workspace is
 * then encrypted with a per-record key derived from that data key (HKDF-SHA256 bound to the record's context,
 * which is also the AES-GCM additional data). To read a value V19 must ask the customer's KMS to unwrap the
 * data key (Decrypt, with the workspace id as encryption context, so every use shows in their CloudTrail).
 * Disabling the key or removing V19's role makes those values unreadable to V19 at once: crypto-shredding the
 * customer controls. The unwrapped data key is held in memory for at most 5 minutes and never stored.
 *
 * V19 reaches the key through a role in the customer's account that trusts V19's OIDC issuer for exactly this
 * workspace's subject; no AWS access key is ever given to V19.
 */

export const CUSTOMER_KEY_SUBJECT_SUFFIX = "customer-key";
export const DATA_KEY_CACHE_MS = 5 * 60_000;
export const ENVELOPE = /^v4\.([a-f0-9]{8})\.(v2\..+)$/;

const REGION = /^[a-z]{2}(-gov)?-[a-z]+-\d$/;
const ROLE_ARN = /^arn:aws(-us-gov|-cn)?:iam::(\d{12}):role\/[\w+=,.@/-]{1,512}$/;
const KEY_ARN = /^arn:aws(-us-gov|-cn)?:kms:([a-z]{2}(?:-gov)?-[a-z]+-\d):(\d{12}):(key\/[a-f0-9-]{36}|alias\/[A-Za-z0-9/_-]{1,250})$/;

export interface CustomerKeyInput { region: string; roleArn: string; keyArn: string }
export type CustomerKeyInputError = "region_invalid" | "role_arn_invalid" | "key_arn_invalid" | "key_region_mismatch" | "key_alias_not_allowed";

export function validateCustomerKeyInput(raw: { region?: unknown; roleArn?: unknown; keyArn?: unknown }): { ok: true; value: CustomerKeyInput } | { ok: false; error: CustomerKeyInputError } {
  const region = typeof raw.region === "string" ? raw.region.trim() : "";
  const roleArn = typeof raw.roleArn === "string" ? raw.roleArn.trim() : "";
  const keyArn = typeof raw.keyArn === "string" ? raw.keyArn.trim() : "";
  if (!REGION.test(region)) return { ok: false, error: "region_invalid" };
  if (!ROLE_ARN.test(roleArn)) return { ok: false, error: "role_arn_invalid" };
  const k = KEY_ARN.exec(keyArn);
  if (!k) return { ok: false, error: "key_arn_invalid" };
  // An alias can be pointed at another key later without V19 noticing; the key itself can't.
  if (k[4].startsWith("alias/")) return { ok: false, error: "key_alias_not_allowed" };
  if (k[2] !== region) return { ok: false, error: "key_region_mismatch" };
  return { ok: true, value: { region, roleArn, keyArn } };
}

export const CUSTOMER_KEY_INPUT_TEXT: Record<CustomerKeyInputError, string> = {
  region_invalid: "Enter the AWS region of the key, such as us-east-1.",
  role_arn_invalid: "Enter the role's full ARN, such as arn:aws:iam::123456789012:role/v19-customer-key.",
  key_arn_invalid: "Enter the key's full ARN, such as arn:aws:kms:us-east-1:123456789012:key/….",
  key_region_mismatch: "The key is in a different region from the one entered.",
  key_alias_not_allowed: "Use the key's own ARN, not an alias: an alias can later point at a different key.",
};

/** The OIDC subject V19 presents to the customer's AWS for this workspace's key. */
export function customerKeySubject(workspaceId: string): string {
  return `org:${workspaceId}:${CUSTOMER_KEY_SUBJECT_SUFFIX}`;
}

/** KMS encryption context: recorded in the customer's CloudTrail with every use, and required to unwrap. */
export function kmsEncryptionContext(workspaceId: string): Record<string, string> {
  return { v19_workspace: workspaceId, v19_purpose: "secrets" };
}

/** Short id of a wrapped data key; written into each envelope so a value names the data key it needs. */
export function dataKeyId(wrappedDataKeyBase64: string): string {
  return createHash("sha256").update(wrappedDataKeyBase64).digest("hex").slice(0, 8);
}

function recordKey(dataKey: Uint8Array, context: string): Uint8Array {
  return new Uint8Array(hkdfSync("sha256", dataKey, Buffer.from("v19-cmk-v4"), Buffer.from(context, "utf8"), 32));
}

export function isCustomerKeyEnvelope(value: string): boolean {
  return ENVELOPE.test(value);
}

export function envelopeKeyId(value: string): string | null {
  return ENVELOPE.exec(value)?.[1] ?? null;
}

export function encryptWithDataKey(dataKey: Uint8Array, keyId: string, plain: string, context: string): string {
  if (dataKey.length !== 32) throw new Error("Data key must be 32 bytes");
  if (!/^[a-f0-9]{8}$/.test(keyId)) throw new Error("Invalid data key id");
  if (!context.trim()) throw new Error("Encryption context is required");
  return `v4.${keyId}.${encryptScopedWithKey(recordKey(dataKey, context), plain, context)}`;
}

export function decryptWithDataKey(dataKey: Uint8Array, value: string, context: string): string {
  const m = ENVELOPE.exec(value);
  if (!m) throw new Error("Invalid customer key envelope");
  return decryptScopedWithKey(recordKey(dataKey, context), m[2], context);
}

/** What the owner pastes into AWS: the role's trust policy and the key policy statement for that role. */
export function customerKeyPolicies(input: { issuerHost: string; workspaceId: string; roleArn: string; accountId: string }): { trustPolicy: string; keyPolicyStatement: string } {
  const trust = {
    Version: "2012-10-17",
    Statement: [{
      Effect: "Allow",
      Principal: { Federated: `arn:aws:iam::${input.accountId}:oidc-provider/${input.issuerHost}` },
      Action: "sts:AssumeRoleWithWebIdentity",
      Condition: { StringEquals: { [`${input.issuerHost}:aud`]: "sts.amazonaws.com", [`${input.issuerHost}:sub`]: customerKeySubject(input.workspaceId) } },
    }],
  };
  const statement = {
    Sid: "AllowV19ForThisWorkspaceOnly",
    Effect: "Allow",
    Principal: { AWS: input.roleArn },
    Action: ["kms:GenerateDataKey", "kms:Decrypt"],
    Resource: "*",
    Condition: { StringEquals: { "kms:EncryptionContext:v19_workspace": input.workspaceId } },
  };
  return { trustPolicy: JSON.stringify(trust, null, 2), keyPolicyStatement: JSON.stringify(statement, null, 2) };
}

export function accountIdOfRole(roleArn: string): string | null {
  return ROLE_ARN.exec(roleArn)?.[2] ?? null;
}

// ---- AWS Signature Version 4 (enough for KMS's JSON API; no SDK client needed) ----

export interface SigV4Credentials { accessKeyId: string; secretAccessKey: string; sessionToken?: string }

const sha256Hex = (s: string) => createHash("sha256").update(s, "utf8").digest("hex");
const hmac = (key: Buffer | string, s: string) => createHmac("sha256", key).update(s, "utf8").digest();

/**
 * Signs one request. `query` must already be in canonical form (sorted, encoded). Returns the headers to send,
 * including Authorization. Header names are lowercased; every header given is signed.
 */
export function signV4(input: { method: string; host: string; path: string; query?: string; headers: Record<string, string>; body: string; region: string; service: string; credentials: SigV4Credentials; amzDate: string }): Record<string, string> {
  const date = input.amzDate.slice(0, 8);
  const headers: Record<string, string> = {};
  for (const [k, v] of Object.entries(input.headers)) headers[k.toLowerCase()] = v.trim().replace(/\s+/g, " ");
  headers.host = input.host;
  headers["x-amz-date"] = input.amzDate;
  if (input.credentials.sessionToken) headers["x-amz-security-token"] = input.credentials.sessionToken;
  const names = Object.keys(headers).sort();
  const signedHeaders = names.join(";");
  const canonical = [input.method, input.path, input.query ?? "", names.map((n) => `${n}:${headers[n]}\n`).join(""), signedHeaders, sha256Hex(input.body)].join("\n");
  const scope = `${date}/${input.region}/${input.service}/aws4_request`;
  const toSign = ["AWS4-HMAC-SHA256", input.amzDate, scope, sha256Hex(canonical)].join("\n");
  const kDate = hmac(`AWS4${input.credentials.secretAccessKey}`, date);
  const signature = createHmac("sha256", hmac(hmac(hmac(kDate, input.region), input.service), "aws4_request")).update(toSign, "utf8").digest("hex");
  return { ...headers, authorization: `AWS4-HMAC-SHA256 Credential=${input.credentials.accessKeyId}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}` };
}

export function amzDate(now: Date): string {
  return now.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
}

// ---- Presentation ----

export type CustomerKeyStatus = "active" | "unreachable";
export interface CustomerKeyView {
  configured: boolean;
  status: CustomerKeyStatus | null;
  region: string | null;
  keyArn: string | null;
  roleArn: string | null;
  lastUsedAt: string | null;
  lastError: string | null;
  lastErrorAt: string | null;
}

export function customerKeySentence(v: CustomerKeyView): string {
  if (!v.configured) return "V19 encrypts your secrets with its own keys.";
  if (v.status === "unreachable") return "V19 can't reach your key right now, so your secrets can't be read. Workloads that need them report them as missing until access is back.";
  return "Your secrets, AI provider keys, the Agent's connector sign-ins and your release-signal, Batches, Airflow, self-hosted Forgejo, Linear, Microsoft Teams, Slack, Jira, ServiceNow, Outlook and GitLab connections and your deploy-gate connections, audit stream tokens, webhook signing secrets, V19 Hosting alert and log drain destinations, Hosting database passwords and the signing secrets of incoming PagerDuty and Opsgenie incident webhooks, and the sign-in of connected Google Cloud projects, AWS accounts and Azure subscriptions are encrypted with a data key that only your AWS KMS key can unlock. Turning the key off, or removing V19's role, makes them unreadable to V19.";
}
