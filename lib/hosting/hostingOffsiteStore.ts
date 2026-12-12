import "server-only";
/**
 * Off-server backups (I/O): the workspace's bucket setting, handing servers presigned addresses for new backups,
 * and recording what they report. Rules in `hostingOffsite.ts`.
 */
import { randomUUID } from "node:crypto";
import { PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { AWS_REQUEST_TIMEOUTS } from "@/lib/aws/awsRequestTimeouts";
import { prisma } from "@/lib/db";
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";
import { signDeployToken } from "@/lib/credentials/credentialSigner";
import { issuerUrl, TOKEN_TTL_SECONDS } from "@/lib/credentials/deployToken";
import {
  OFFSITE_MAX_ATTEMPTS, OFFSITE_PER_POLL, OFFSITE_URL_TTL_SECONDS, newestOwed, offsiteKey, offsitePolicies, offsiteSentence, offsiteSubject,
  shouldHandOut, validateOffsiteInput, type OffsiteInput, type OffsiteSource,
} from "@/lib/hosting/hostingOffsite";

type Ctx = { organizationId: string; userId: string };
type Creds = { accessKeyId: string; secretAccessKey: string; sessionToken: string };
export interface OffsiteDeps { fetchImpl: typeof fetch; sign: typeof signDeployToken; presign: (input: OffsiteInput, creds: Creds, key: string) => Promise<string>; now: () => Date }

const defaultDeps: OffsiteDeps = {
  fetchImpl: fetch,
  sign: signDeployToken,
  presign: (t, creds, key) => getSignedUrl(new S3Client({ ...AWS_REQUEST_TIMEOUTS, region: t.region, credentials: creds }), new PutObjectCommand({ Bucket: t.bucket, Key: key }), { expiresIn: OFFSITE_URL_TTL_SECONDS }),
  now: () => new Date(),
};

async function audit(ctx: { organizationId: string; userId: string | null }, kind: string, summary: string, detailJson?: Record<string, unknown>) {
  await appendAuditEvent(prisma as unknown as AuditEventRepo, { organizationId: ctx.organizationId, kind, subjectKind: "hosting_offsite", subjectId: ctx.organizationId, summary, actorUserId: ctx.userId, ...(detailJson ? { detailJson } : {}) }).catch(() => undefined);
}

const issuerHost = () => { try { return new URL(issuerUrl()).host; } catch { return ""; } };

/** Signs in as the customer's role for 15 minutes; throws a short reason. */
export async function assumeOffsiteRole(org: string, t: OffsiteInput, deps: OffsiteDeps = defaultDeps): Promise<Creds> {
  const iat = Math.floor(deps.now().getTime() / 1000);
  let token: string | null = null;
  try { token = await deps.sign({ iss: issuerUrl(), sub: offsiteSubject(org), aud: "sts.amazonaws.com", iat, nbf: iat - 5, exp: iat + TOKEN_TTL_SECONDS, jti: randomUUID(), v19_org: org }); } catch { token = null; }
  if (!token) throw new Error("issuer_not_configured");
  const q = new URLSearchParams({ Action: "AssumeRoleWithWebIdentity", Version: "2011-06-15", RoleArn: t.roleArn, RoleSessionName: "v19-hosting-backups", WebIdentityToken: token, DurationSeconds: "900" });
  let text = "";
  let status = 0;
  try {
    const r = await deps.fetchImpl(`https://sts.${t.region}.amazonaws.com/`, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: q.toString(), signal: AbortSignal.timeout(10_000) });
    status = r.status; text = await r.text();
  } catch { throw new Error("aws_sts_network_error"); }
  if (status < 200 || status >= 300) throw new Error(`aws_sts_http_${status}${/<Code>([A-Za-z]+)<\/Code>/.exec(text)?.[1] ? `_${/<Code>([A-Za-z]+)<\/Code>/.exec(text)![1]}` : ""}`.slice(0, 120));
  const pick = (tag: string) => text.match(new RegExp(`<${tag}>([^<]+)</${tag}>`))?.[1] ?? "";
  const creds = { accessKeyId: pick("AccessKeyId"), secretAccessKey: pick("SecretAccessKey"), sessionToken: pick("SessionToken") };
  if (!creds.accessKeyId || !creds.secretAccessKey || !creds.sessionToken) throw new Error("aws_sts_unreadable");
  return creds;
}

export async function readOffsite(org: string) {
  const [t, copies] = await Promise.all([
    prisma.hostingOffsiteTarget.findUnique({ where: { organizationId: org } }),
    prisma.hostingOffsiteCopy.findMany({ where: { organizationId: org }, orderBy: { createdAt: "desc" }, take: 20 }),
  ]);
  const lastCopiedAt = copies.find((c) => c.status === "copied")?.copiedAt ?? null;
  const failing = copies.filter((c) => c.status === "failed").length;
  const host = issuerHost();
  return {
    target: t ? { region: t.region, bucket: t.bucket, prefix: t.prefix, roleArn: t.roleArn } : null,
    subject: offsiteSubject(org),
    issuerHost: host,
    sentence: offsiteSentence({ configured: Boolean(t), lastCopiedAt, failing }),
    policies: t ? offsitePolicies({ issuerHost: host, workspaceId: org, roleArn: t.roleArn, bucket: t.bucket, prefix: t.prefix }) : null,
    copies: copies.map((c) => ({ id: c.id, source: c.source, name: c.name, file: c.file, objectKey: c.objectKey, status: c.status, attempts: c.attempts, sizeBytes: c.sizeBytes === null ? null : Number(c.sizeBytes), error: c.error, copiedAt: c.copiedAt, createdAt: c.createdAt })),
  };
}

/** Owners and admins: saves the bucket after checking V19 can sign in as the role. */
export async function saveOffsite(ctx: Ctx, raw: Record<string, unknown>, deps: OffsiteDeps = defaultDeps) {
  const v = validateOffsiteInput(raw);
  if (!v.ok) return v;
  try { await assumeOffsiteRole(ctx.organizationId, v.value, deps); } catch (e) { return { ok: false as const, error: "role_sign_in_failed" as const, detail: (e as Error).message }; }
  const before = await prisma.hostingOffsiteTarget.findUnique({ where: { organizationId: ctx.organizationId } });
  await prisma.hostingOffsiteTarget.upsert({ where: { organizationId: ctx.organizationId }, create: { organizationId: ctx.organizationId, ...v.value, createdByUserId: ctx.userId }, update: { ...v.value } });
  await audit(ctx, "hosting.offsite_backups_set", `Backups are now copied to s3://${v.value.bucket}/${v.value.prefix} (${v.value.region})`, { before: before ? { bucket: before.bucket, prefix: before.prefix, region: before.region, roleArn: before.roleArn } : null, after: v.value });
  return { ok: true as const };
}

export async function removeOffsite(ctx: Ctx) {
  const gone = await prisma.hostingOffsiteTarget.deleteMany({ where: { organizationId: ctx.organizationId } });
  if (!gone.count) return { ok: false as const, error: "not_set_up" as const };
  await prisma.hostingOffsiteCopy.updateMany({ where: { organizationId: ctx.organizationId, status: "requested" }, data: { status: "failed", error: "copying_switched_off" } });
  await audit(ctx, "hosting.offsite_backups_removed", "Backups are no longer copied off the servers; copies already in the bucket stay there");
  return { ok: true as const };
}

export interface OffsiteUpload { copyId: string; source: OffsiteSource; name: string; file: string; url: string }

/** For a server's check-in: the newest backup of each disk and database not yet copied, with a presigned address. */
export async function offsiteUploadsFor(server: { id: string; organizationId: string }, deps: OffsiteDeps = defaultDeps): Promise<OffsiteUpload[]> {
  const t = await prisma.hostingOffsiteTarget.findUnique({ where: { organizationId: server.organizationId } });
  if (!t) return [];
  const now = deps.now();
  const [disks, dbs, rows] = await Promise.all([
    prisma.hostingDiskState.findMany({ where: { serverId: server.id, organizationId: server.organizationId }, select: { slot: true, backups: true } }),
    prisma.hostingDatabase.findMany({ where: { serverId: server.id, organizationId: server.organizationId }, select: { slug: true, backups: true } }),
    prisma.hostingOffsiteCopy.findMany({ where: { serverId: server.id, organizationId: server.organizationId }, orderBy: { createdAt: "desc" }, take: 500 }),
  ]);
  const seen = (source: OffsiteSource, name: string) => new Set(rows.filter((r) => r.source === source && r.name === name).map((r) => r.file));
  for (const [source, list] of [["disk", disks.map((d) => ({ name: d.slot, backups: d.backups }))], ["database", dbs.map((d) => ({ name: d.slug, backups: d.backups }))]] as const) {
    for (const s of list) {
      const file = newestOwed(s.backups, seen(source, s.name));
      const key = file ? offsiteKey(t.prefix, source, s.name, file) : null;
      if (!file || !key) continue;
      const created = await prisma.hostingOffsiteCopy.create({ data: { organizationId: server.organizationId, serverId: server.id, source, name: s.name, file, objectKey: key, status: "requested" } }).catch(() => null);
      if (created) rows.unshift(created);
    }
  }
  const due = rows.filter((r) => shouldHandOut(r, now)).slice(0, OFFSITE_PER_POLL);
  if (!due.length) return [];
  let creds: Creds;
  try { creds = await assumeOffsiteRole(server.organizationId, t, deps); } catch (e) {
    await prisma.hostingOffsiteCopy.updateMany({ where: { id: { in: due.map((d) => d.id) } }, data: { error: (e as Error).message.slice(0, 200) } });
    return [];
  }
  const out: OffsiteUpload[] = [];
  for (const r of due) {
    const attempts = r.attempts + 1;
    const moved = await prisma.hostingOffsiteCopy.updateMany({ where: { id: r.id, status: "requested", attempts: r.attempts }, data: { attempts, handedAt: now } });
    if (moved.count !== 1) continue;
    try { out.push({ copyId: r.id, source: r.source as OffsiteSource, name: r.name, file: r.file, url: await deps.presign(t, creds, r.objectKey) }); } catch { /* tried again later */ }
  }
  // A copy handed out as often as allowed and never reported is a failure, said once.
  await prisma.hostingOffsiteCopy.updateMany({ where: { serverId: server.id, status: "requested", attempts: { gte: OFFSITE_MAX_ATTEMPTS }, handedAt: { lt: new Date(now.getTime() - 60 * 60_000) } }, data: { status: "failed", error: "the server never reported the copy" } });
  return out;
}

export interface OffsiteReport { copyId: string; ok: boolean; sizeBytes?: number; error?: string }
export function parseOffsiteReports(raw: unknown): OffsiteReport[] {
  if (!Array.isArray(raw)) return [];
  return raw.slice(0, 20).flatMap((r) => {
    if (!r || typeof r !== "object") return [];
    const o = r as Record<string, unknown>;
    if (typeof o.copyId !== "string" || !/^[A-Za-z0-9_-]{1,64}$/.test(o.copyId) || typeof o.ok !== "boolean") return [];
    return [{ copyId: o.copyId, ok: o.ok, ...(typeof o.sizeBytes === "number" && Number.isFinite(o.sizeBytes) && o.sizeBytes >= 0 ? { sizeBytes: Math.floor(o.sizeBytes) } : {}), ...(typeof o.error === "string" ? { error: o.error.slice(0, 200) } : {}) }];
  });
}

export async function applyOffsiteReports(server: { id: string; organizationId: string }, reports: OffsiteReport[], now = new Date()) {
  for (const r of reports) {
    const row = await prisma.hostingOffsiteCopy.findFirst({ where: { id: r.copyId, serverId: server.id, organizationId: server.organizationId, status: "requested" } });
    if (!row) continue;
    if (r.ok) {
      await prisma.hostingOffsiteCopy.update({ where: { id: row.id }, data: { status: "copied", copiedAt: now, error: null, ...(r.sizeBytes !== undefined ? { sizeBytes: BigInt(r.sizeBytes) } : {}) } });
    } else {
      const last = row.attempts >= OFFSITE_MAX_ATTEMPTS;
      await prisma.hostingOffsiteCopy.update({ where: { id: row.id }, data: { error: r.error ?? "the copy failed", ...(last ? { status: "failed" } : { handedAt: null }) } });
      if (last) await audit({ organizationId: server.organizationId, userId: null }, "hosting.offsite_copy_failed", `Could not copy ${row.source} backup ${row.file} (${row.name}) to the bucket: ${r.error ?? "the copy failed"}`, { copyId: row.id });
    }
  }
}
