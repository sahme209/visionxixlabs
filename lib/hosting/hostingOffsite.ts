/**
 * Off-server backups: V19 Hosting copies each new disk and database backup into the customer's own S3 bucket,
 * so a lost server never takes its backups with it (Render and Railway keep backups only on their side).
 * V19 holds no AWS access key: it assumes the customer's role through its OIDC issuer (subject
 * `org:<ws>:hosting-backups`) and hands the server a 15-minute presigned PUT for one object; the role may only
 * `s3:PutObject` under the chosen prefix. Pure rules, safe in the browser.
 */
export interface OffsiteInput { region: string; bucket: string; prefix: string; roleArn: string }
export type OffsiteInputError = "region_invalid" | "bucket_invalid" | "prefix_invalid" | "role_arn_invalid";

export const OFFSITE_URL_TTL_SECONDS = 900;
/** How many copies one server is handed per check-in. */
export const OFFSITE_PER_POLL = 4;
/** A copy handed out and not reported within this long is handed out again with a fresh address. */
export const OFFSITE_RETRY_MINUTES = 20;
export const OFFSITE_MAX_ATTEMPTS = 3;

const REGION = /^[a-z]{2}(-gov)?-[a-z]+-\d$/;
const BUCKET = /^(?!xn--)(?!.*\.\.)[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/;
const ROLE = /^arn:aws(-us-gov|-cn)?:iam::(\d{12}):role\/[\w+=,.@\/-]{1,512}$/;

export function validateOffsiteInput(raw: { region?: unknown; bucket?: unknown; prefix?: unknown; roleArn?: unknown }): { ok: true; value: OffsiteInput } | { ok: false; error: OffsiteInputError } {
  const region = typeof raw.region === "string" ? raw.region.trim() : "";
  const bucket = typeof raw.bucket === "string" ? raw.bucket.trim() : "";
  const roleArn = typeof raw.roleArn === "string" ? raw.roleArn.trim() : "";
  let prefix = typeof raw.prefix === "string" ? raw.prefix.trim().replace(/^\/+/, "") : "";
  if (!REGION.test(region)) return { ok: false, error: "region_invalid" };
  if (!BUCKET.test(bucket) || /^\d+\.\d+\.\d+\.\d+$/.test(bucket)) return { ok: false, error: "bucket_invalid" };
  if (prefix && !prefix.endsWith("/")) prefix += "/";
  if (prefix.length > 200 || prefix.includes("..") || prefix.includes("//") || !/^[A-Za-z0-9!_.*'()\/-]*$/.test(prefix)) return { ok: false, error: "prefix_invalid" };
  if (!ROLE.test(roleArn)) return { ok: false, error: "role_arn_invalid" };
  return { ok: true, value: { region, bucket, prefix: prefix || "v19-backups/", roleArn } };
}

export function offsiteSubject(workspaceId: string): string {
  return `org:${workspaceId}:hosting-backups`;
}

/** The trust policy and the only permission the role needs, for the setup form to show. */
export function offsitePolicies(input: { issuerHost: string; workspaceId: string; roleArn: string; bucket: string; prefix: string }): { trustPolicy: string; permissionPolicy: string } {
  const account = ROLE.exec(input.roleArn)?.[2] ?? "<account>";
  const trustPolicy = JSON.stringify({ Version: "2012-10-17", Statement: [{ Effect: "Allow", Principal: { Federated: `arn:aws:iam::${account}:oidc-provider/${input.issuerHost}` }, Action: "sts:AssumeRoleWithWebIdentity", Condition: { StringEquals: { [`${input.issuerHost}:aud`]: "sts.amazonaws.com", [`${input.issuerHost}:sub`]: offsiteSubject(input.workspaceId) } } }] }, null, 2);
  const permissionPolicy = JSON.stringify({ Version: "2012-10-17", Statement: [{ Effect: "Allow", Action: "s3:PutObject", Resource: `arn:aws:s3:::${input.bucket}/${input.prefix}*` }] }, null, 2);
  return { trustPolicy, permissionPolicy };
}

export type OffsiteSource = "disk" | "database";
const PART = /^[a-z0-9][a-z0-9-]{0,62}$/;
const FILE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,159}$/;

/** `<prefix><disks|databases>/<name>/<file>`; null for anything that isn't a plain backup name. */
export function offsiteKey(prefix: string, source: OffsiteSource, name: string, file: string): string | null {
  if (!PART.test(name) || !FILE.test(file)) return null;
  return `${prefix}${source === "disk" ? "disks" : "databases"}/${name}/${file}`;
}

/** Only the newest backup is owed: turning this on never uploads a server's whole history. */
export function newestOwed(backupsNewestFirst: unknown, copied: ReadonlySet<string>): string | null {
  if (!Array.isArray(backupsNewestFirst)) return null;
  const first = backupsNewestFirst.find((b) => b && typeof b === "object" && typeof (b as { file?: unknown }).file === "string" && FILE.test((b as { file: string }).file) && !String((b as { file: string }).file).includes("before-restore"));
  if (!first) return null;
  const file = (first as { file: string }).file;
  return copied.has(file) ? null : file;
}

/** A requested copy is handed out again once its address may have expired, up to the attempt limit. */
export function shouldHandOut(row: { status: string; attempts: number; handedAt: Date | null }, now: Date): boolean {
  if (row.status !== "requested") return false;
  if (row.attempts >= OFFSITE_MAX_ATTEMPTS) return false;
  return !row.handedAt || now.getTime() - row.handedAt.getTime() >= OFFSITE_RETRY_MINUTES * 60_000;
}

export function offsiteSentence(v: { configured: boolean; lastCopiedAt: Date | string | null; failing: number }): string {
  if (!v.configured) return "Backups stay on each server only. Add your own S3 bucket so a lost server never takes its backups with it.";
  const last = v.lastCopiedAt ? `Last copy ${new Date(v.lastCopiedAt).toISOString().slice(0, 16).replace("T", " ")} UTC.` : "No backup has been copied yet; the next one will be.";
  return `Each new disk and database backup is copied to your bucket. ${last}${v.failing ? ` ${v.failing} ${v.failing === 1 ? "copy" : "copies"} failed; see below.` : ""}`;
}
