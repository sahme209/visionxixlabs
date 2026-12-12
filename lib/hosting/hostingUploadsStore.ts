import "server-only";
/**
 * V19 Hosting CLI deploys (IO): store an uploaded folder, record the deployment the app's preview server builds,
 * keep the newest few running, and read one deployment's status, address and log lines.
 */
import { prisma } from "@/lib/db";
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";
import { cleanFacts } from "@/lib/hosting/hostingKernel";
import { buildImageTag, buildsOnServer, defaultHost } from "@/lib/hosting/hostingPlatform";
import { devVariables, rolloutDockerfile, rolloutLogs } from "@/lib/hosting/hostingApps";
import { checkUpload, uploadLabel, uploadSlot, uploadsToRetire } from "@/lib/hosting/hostingUploads";
import { workerOf } from "@/lib/hosting/hostingWorker";

const APP_REF_RE = /^[A-Za-z0-9_-]{1,64}$/;

export type UploadDeployError = "app_not_found" | "uploads_need_server_builds" | "no_preview_server" | "upload_empty" | "upload_too_large" | "upload_not_gzip" | "upload_not_tar" | "hosting_unavailable" | "worker_no_address";

export interface UploadDeployment { id: string; appId: string; appSlug: string; slot: string; status: string; reason: string | null; url: string | null; sha256: string; label: string; createdAt: string; finishedAt: string | null; removedAt: string | null }

/** The app by slug or id, in this workspace. */
async function findApp(organizationId: string, ref: string) {
  if (!APP_REF_RE.test(ref)) return null;
  return prisma.hostingApp.findFirst({ where: { organizationId, OR: [{ slug: ref.toLowerCase() }, { id: ref }] } });
}

/**
 * Deploy an uploaded folder (a gzip'd tar without a top folder) to the app's preview server. Like a pull-request
 * preview it runs with the earliest environment's plain variables, never secrets, and gets its own HTTPS address.
 */
export async function createUploadDeployment(input: { organizationId: string; appRef: string; gz: Buffer; userId: string | null; apiKeyId: string | null; message: string | null }): Promise<{ ok: true; deployment: UploadDeployment } | { ok: false; error: UploadDeployError }> {
  const app = await findApp(input.organizationId, input.appRef).catch(() => undefined);
  if (app === undefined) return { ok: false, error: "hosting_unavailable" };
  if (!app) return { ok: false, error: "app_not_found" };
  if (!buildsOnServer(app.buildMode)) return { ok: false, error: "uploads_need_server_builds" };
  // A folder deploy is a preview with its own address; a background worker has none.
  if (workerOf(app.routing)) return { ok: false, error: "worker_no_address" };
  const server = app.previewServerId ? await prisma.hostingServer.findFirst({ where: { id: app.previewServerId, organizationId: app.organizationId, status: "active" }, select: { id: true, facts: true } }) : null;
  if (!server) return { ok: false, error: "no_preview_server" };
  const check = checkUpload(input.gz);
  if (!check.ok) return { ok: false, error: check.error };
  const config: Array<[string, string]> = [...await devVariables(app).catch(() => []), ["V19_PREVIEW", "1"], ["V19_DEPLOY_SOURCE", "cli"]];
  const label = uploadLabel(input.message, check.sha256);
  let rolloutId: string;
  let slot: string;
  try {
    ({ rolloutId, slot } = await prisma.$transaction(async (tx) => {
      const upload = await tx.hostingUpload.create({ data: { organizationId: app.organizationId, appId: app.id, bytes: new Uint8Array(input.gz), sizeBytes: input.gz.length, sha256: check.sha256, createdByUserId: input.userId, apiKeyId: input.apiKeyId } });
      const slotName = uploadSlot(app.slug, upload.id);
      const rollout = await tx.hostingRollout.create({ data: {
        organizationId: app.organizationId, appId: app.id, serverId: server.id, repositoryFullName: app.repositoryFullName, slot: slotName, kind: "upload",
        pullRequestTitle: label, branch: null, commitSha: check.sha256, triggeredByUserId: input.userId,
        buildMode: "dockerfile", dockerfilePath: rolloutDockerfile(app), image: buildImageTag(slotName, check.sha256), port: app.port, healthPath: app.healthPath, domains: [], config,
      } });
      await tx.hostingUpload.update({ where: { id: upload.id }, data: { rolloutId: rollout.id } });
      return { rolloutId: rollout.id, slot: slotName };
    }));
  } catch {
    return { ok: false, error: "hosting_unavailable" };
  }
  // Keep the newest few folder deployments running; the server removes older ones on its next check.
  const now = new Date();
  const live = await prisma.hostingRollout.findMany({ where: { appId: app.id, organizationId: app.organizationId, kind: "upload" }, orderBy: { createdAt: "desc" }, take: 50, select: { id: true, removedAt: true } }).catch(() => []);
  const retire = uploadsToRetire(live).map((r) => r.id);
  if (retire.length) {
    await prisma.hostingRollout.updateMany({ where: { id: { in: retire } }, data: { removedAt: now, status: "removed", finishedAt: now } }).catch(() => undefined);
    await prisma.hostingUpload.deleteMany({ where: { rolloutId: { in: retire } } }).catch(() => undefined);
  }
  await appendAuditEvent(prisma as unknown as AuditEventRepo, { organizationId: app.organizationId, kind: "hosting.upload_deployed", subjectKind: "hosting_app", subjectId: app.id, outcome: "success",
    summary: `Folder deploy of ${app.name} (${label}, ${Math.max(1, Math.round(input.gz.length / 1024))} KB) from the CLI${input.apiKeyId ? " with an API key" : ""}`,
    actorUserId: input.userId, detailJson: { rolloutId, sha256: check.sha256, sizeBytes: input.gz.length, apiKeyId: input.apiKeyId, retired: retire.length } }).catch(() => undefined);
  const host = defaultHost(slot, cleanFacts(server.facts).publicIp);
  return { ok: true, deployment: { id: rolloutId, appId: app.id, appSlug: app.slug, slot, status: "pending", reason: null, url: host ? `https://${host}` : null, sha256: check.sha256, label, createdAt: now.toISOString(), finishedAt: null, removedAt: null } };
}

/** One folder deployment with its log lines after `after` (a log line id), for `vxl host deploy` to follow. */
export async function uploadDeploymentStatus(organizationId: string, rolloutId: string, after: bigint) {
  if (!APP_REF_RE.test(rolloutId)) return null;
  const row = await prisma.hostingRollout.findFirst({ where: { id: rolloutId, organizationId, kind: "upload" }, select: { id: true, appId: true, slot: true, serverId: true, status: true, reason: true, commitSha: true, pullRequestTitle: true, createdAt: true, finishedAt: true, removedAt: true } });
  if (!row) return null;
  const [server, app, logs] = await Promise.all([
    prisma.hostingServer.findFirst({ where: { id: row.serverId, organizationId }, select: { facts: true } }),
    row.appId ? prisma.hostingApp.findFirst({ where: { id: row.appId, organizationId }, select: { slug: true } }) : Promise.resolve(null),
    rolloutLogs(organizationId, rolloutId, after),
  ]);
  const host = defaultHost(row.slot, server ? cleanFacts(server.facts).publicIp : undefined);
  const deployment: UploadDeployment = { id: row.id, appId: row.appId ?? "", appSlug: app?.slug ?? "", slot: row.slot, status: row.status, reason: row.reason, url: host && !row.removedAt ? `https://${host}` : null, sha256: row.commitSha, label: row.pullRequestTitle ?? uploadLabel(null, row.commitSha), createdAt: row.createdAt.toISOString(), finishedAt: row.finishedAt?.toISOString() ?? null, removedAt: row.removedAt?.toISOString() ?? null };
  return { deployment, logs: (logs?.lines ?? []).map((l) => ({ id: l.id, stream: l.stream, text: l.text, at: l.at.toISOString() })) };
}

/** The uploaded archive of a folder deployment this server is about to build, or null. */
export async function uploadArchive(organizationId: string, rolloutId: string): Promise<Buffer | null> {
  const row = await prisma.hostingUpload.findFirst({ where: { rolloutId, organizationId }, select: { bytes: true } });
  return row ? Buffer.from(row.bytes) : null;
}

/** A folder deployment finished building (or failed): its uploaded bytes are no longer needed. */
export async function dropUploadArchive(organizationId: string, rolloutId: string): Promise<void> {
  await prisma.hostingUpload.deleteMany({ where: { rolloutId, organizationId } }).catch(() => undefined);
}
