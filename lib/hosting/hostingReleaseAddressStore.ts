import "server-only";
/**
 * V19 Hosting: open any release on its own address (IO). Records a copy of the release ("snapshot" rollout) on the
 * app's preview server; the server runs it like a preview on its next check. See hostingReleaseAddress.ts for rules.
 */
import { prisma } from "@/lib/db";
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";
import { cleanFacts } from "@/lib/hosting/hostingKernel";
import { buildImageTag, buildsOnServer, defaultHost } from "@/lib/hosting/hostingPlatform";
import { devVariables, rolloutDockerfile } from "@/lib/hosting/hostingApps";
import { releaseAddressEndsAt, releaseAddressesToRetire, releaseAddressPlan, releaseAddressSlot, type ReleaseAddressError } from "@/lib/hosting/hostingReleaseAddress";
import { workerOf } from "@/lib/hosting/hostingWorker";

const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

export type OpenReleaseError = ReleaseAddressError | "app_not_found" | "worker_no_address";
export type OpenReleaseResult = { ok: true; url: string | null; slot: string; endsAt: string; reused: boolean } | { ok: false; error: OpenReleaseError };

/**
 * Run a copy of one release at its own address. Opening a copy that is still running returns it as it is; a stopped
 * one starts again at the same address.
 */
export async function openReleaseAddress(ctx: { organizationId: string; userId: string }, appId: string, releaseId: unknown, now = new Date()): Promise<OpenReleaseResult> {
  if (!ID_RE.test(appId)) return { ok: false, error: "app_not_found" };
  if (typeof releaseId !== "string" || !ID_RE.test(releaseId)) return { ok: false, error: "release_not_found" };
  const app = await prisma.hostingApp.findFirst({ where: { id: appId, organizationId: ctx.organizationId } });
  if (!app) return { ok: false, error: "app_not_found" };
  // A release copy runs at its own address; a background worker has none (and a second copy would do its work twice).
  if (workerOf(app.routing)) return { ok: false, error: "worker_no_address" };
  const release = await prisma.hostingRollout.findFirst({ where: { id: releaseId, appId: app.id, organizationId: ctx.organizationId }, select: { id: true, kind: true, status: true, serverId: true, image: true, builtImageId: true, buildMode: true, dockerfilePath: true, commitSha: true, branch: true, environmentId: true } });
  const plan = releaseAddressPlan(release, { buildsOnServer: buildsOnServer(app.buildMode), previewServerId: app.previewServerId });
  if (!plan.ok || !release) return { ok: false, error: plan.ok ? "release_not_found" : plan.error };
  const server = await prisma.hostingServer.findFirst({ where: { id: app.previewServerId!, organizationId: ctx.organizationId, status: "active" }, select: { id: true, facts: true } });
  if (!server) return { ok: false, error: "no_preview_server" };
  const slot = releaseAddressSlot(app.slug, release.id);
  const host = defaultHost(slot, cleanFacts(server.facts).publicIp);
  const url = host ? `https://${host}` : null;
  const running = await prisma.hostingRollout.findFirst({ where: { appId: app.id, organizationId: ctx.organizationId, kind: "snapshot", slot, removedAt: null, status: { notIn: ["failed", "removed", "superseded"] } }, orderBy: { createdAt: "desc" }, select: { id: true, createdAt: true } });
  if (running) return { ok: true, url, slot, endsAt: releaseAddressEndsAt(running.createdAt).toISOString(), reused: true };
  const environment = release.environmentId ? await prisma.environment.findFirst({ where: { id: release.environmentId, organizationId: ctx.organizationId }, select: { slug: true } }) : null;
  const config: Array<[string, string]> = [...await devVariables(app).catch(() => []), ["V19_PREVIEW", "1"], ["V19_RELEASE_COPY_OF", environment?.slug ?? "release"]];
  await prisma.hostingRollout.create({ data: {
    organizationId: app.organizationId, appId: app.id, serverId: server.id, repositoryFullName: app.repositoryFullName, slot, kind: "snapshot",
    branch: release.branch, commitSha: release.commitSha, triggeredByUserId: ctx.userId, port: app.port, healthPath: app.healthPath, domains: [], config,
    ...(plan.buildMode === "image"
      ? { buildMode: "image", image: plan.image }
      : { buildMode: "dockerfile", dockerfilePath: plan.dockerfilePath ?? rolloutDockerfile(app), image: buildImageTag(slot, release.commitSha) }),
  } });
  // Keep the newest few copies running; the server stops older ones on its next check.
  const live = await prisma.hostingRollout.findMany({ where: { appId: app.id, organizationId: ctx.organizationId, kind: "snapshot" }, orderBy: { createdAt: "desc" }, take: 50, select: { id: true, removedAt: true } }).catch(() => []);
  const retire = releaseAddressesToRetire(live).map((r) => r.id);
  if (retire.length) await prisma.hostingRollout.updateMany({ where: { id: { in: retire } }, data: { removedAt: now, status: "removed", finishedAt: now } }).catch(() => undefined);
  await appendAuditEvent(prisma as unknown as AuditEventRepo, { organizationId: ctx.organizationId, kind: "hosting.release_opened", subjectKind: "hosting_app", subjectId: app.id, outcome: "success",
    summary: `Opened ${app.name} ${release.commitSha.slice(0, 7)}${environment ? ` (as released to ${environment.slug})` : ""} on its own address${plan.buildMode === "image" ? ", same image" : ", rebuilt from the same commit"}`,
    actorUserId: ctx.userId, detailJson: { releaseId: release.id, slot, reused: plan.buildMode === "image", retired: retire.length } }).catch(() => undefined);
  return { ok: true, url, slot, endsAt: releaseAddressEndsAt(now).toISOString(), reused: false };
}
