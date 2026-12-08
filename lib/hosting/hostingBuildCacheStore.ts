import "server-only";
/**
 * V19 Hosting build cache (IO): "Clear build cache" for an app. Bumps the app's cache generation; each server then
 * runs every step of the next build of each environment and starts the framework cache from nothing.
 * See hostingBuildCache.ts for what the cache holds.
 */
import { prisma } from "@/lib/db";
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";

const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

export async function clearBuildCache(ctx: { organizationId: string; userId: string }, appId: string): Promise<{ ok: true } | { ok: false; error: "app_not_found" }> {
  if (!ID_RE.test(appId)) return { ok: false, error: "app_not_found" };
  const app = await prisma.hostingApp.findFirst({ where: { id: appId, organizationId: ctx.organizationId }, select: { id: true, name: true } });
  if (!app) return { ok: false, error: "app_not_found" };
  const updated = await prisma.hostingApp.update({ where: { id: app.id }, data: { buildCacheGeneration: { increment: 1 } }, select: { buildCacheGeneration: true } });
  await appendAuditEvent(prisma as unknown as AuditEventRepo, { organizationId: ctx.organizationId, kind: "hosting.build_cache_cleared", subjectKind: "hosting_app", subjectId: app.id, outcome: "success",
    summary: `Cleared the build cache of ${app.name}; the next build of each environment runs every step`, actorUserId: ctx.userId, detailJson: { generation: updated.buildCacheGeneration } }).catch(() => undefined);
  return { ok: true };
}
