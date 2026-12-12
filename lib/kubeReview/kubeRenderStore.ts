import "server-only";
/**
 * Saves and reads rendered Helm charts and Kustomize builds that CI sent (kubeRender.ts). Saving is not
 * best-effort: CI is told whether V19 kept the render. Reading is: a failed or missing table read means no
 * render, so the review falls back to "not checked" for template files, never a guess.
 */
import { prisma } from "@/lib/db";
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";
import { KUBE_RENDER_MAX_SOURCES, type KubeRenderUpload, type KubeRenderer, type RenderedSource } from "./kubeRender";

/** Renders older than this are removed when a newer one for the same repository is saved. */
export const KUBE_RENDER_KEEP_DAYS = 90;

export async function saveRender(caller: { organizationId: string; apiKeyId: string }, upload: KubeRenderUpload, now = new Date()): Promise<{ id: string; replaced: boolean }> {
  const key = { organizationId: caller.organizationId, repository: upload.repository, commit: upload.commit, source: upload.source };
  const existing = await prisma.kubeRenderedManifest.findUnique({ where: { organizationId_repository_commit_source: key }, select: { id: true } });
  const data = { renderer: upload.renderer, manifests: upload.manifests, objects: upload.objects, digest: upload.digest, apiKeyId: caller.apiKeyId };
  const row = existing
    ? await prisma.kubeRenderedManifest.update({ where: { id: existing.id }, data, select: { id: true } })
    : await prisma.kubeRenderedManifest.create({ data: { ...key, ...data }, select: { id: true } });
  try {
    await prisma.kubeRenderedManifest.deleteMany({ where: { organizationId: caller.organizationId, repository: upload.repository, createdAt: { lt: new Date(now.getTime() - KUBE_RENDER_KEEP_DAYS * 86_400_000) } } });
  } catch { /* best-effort */ }
  try {
    await appendAuditEvent(prisma as unknown as AuditEventRepo, {
      organizationId: caller.organizationId, kind: "kubernetes_render.received", subjectKind: "kube_render", subjectId: row.id, actorUserId: null,
      summary: `CI sent a ${upload.renderer} render of ${upload.repository}/${upload.source} at ${upload.commit.slice(0, 12)} (${upload.objects} objects${upload.sealedSecretValues ? `, ${upload.sealedSecretValues} Secret values sealed` : ""}).`,
    });
  } catch { /* best-effort */ }
  return { id: row.id, replaced: Boolean(existing) };
}

/** Rendered sources for one repository at one commit; [] when none or unreadable. */
export async function readRenders(organizationId: string, repository: string, commit: string): Promise<RenderedSource[]> {
  try {
    const rows = await prisma.kubeRenderedManifest.findMany({
      where: { organizationId, repository, commit: commit.toLowerCase() },
      select: { source: true, renderer: true, manifests: true }, orderBy: { source: "asc" }, take: KUBE_RENDER_MAX_SOURCES,
    });
    return rows.map((r) => ({ source: r.source, renderer: r.renderer as KubeRenderer, manifests: r.manifests }));
  } catch {
    return [];
  }
}
