import { randomUUID } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { publicUrl } from "@/lib/http/publicUrl";
import { currentContext } from "@/lib/auth/currentContext";
import { isAdminOrOwner } from "@/lib/auth/platformAdmin";
import { isSameOriginRequest } from "@/lib/auth/requestOrigin";
import { prisma } from "@/lib/db";
import { record as auditRecord } from "@/lib/audit/secureAudit";
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";
import type { CorrelationId, OrganizationId, UserId } from "@/lib/domain/ids";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const SHA = /^[0-9a-f]{40}$/;
const MAX_ACTIVE_BLOCKS = 200;

/**
 * POST (form) — block or unblock a release: one commit of a repository that must not be deployed to any
 * environment, by any path (ordinary, automatic, emergency bypass or rollback). Owners and admins only.
 * Fields: action=block, repository, commitSha (40 hex characters), reason — or action=unblock, id.
 * Unblocking keeps the record. Redirects back to Services with the result.
 */
export async function POST(req: NextRequest) {
  if (!isSameOriginRequest(req)) return NextResponse.json({ ok: false, error: "invalid_request_origin" }, { status: 403 });
  const c = await currentContext();
  if (!c.isAuthenticated || !c.organizationId || !c.userId) return NextResponse.json({ ok: false, error: "auth_required" }, { status: 401 });
  if (!isAdminOrOwner({ email: c.email, roles: c.roles })) return NextResponse.json({ ok: false, error: "workspace_admin_required" }, { status: 403 });
  const organizationId = String(c.organizationId), userId = String(c.userId);
  const back = (result: string) => {
    const url = publicUrl("/control/services", req);
    url.searchParams.set("block", result);
    url.hash = "blocked-releases";
    return NextResponse.redirect(url, 303);
  };
  let form: FormData;
  try { form = await req.formData(); } catch { return back("invalid"); }
  const field = (name: string) => { const v = form.get(name); return typeof v === "string" ? v.trim() : ""; };
  const audit = async (kind: "release.blocked" | "release.unblocked", repositoryFullName: string, commitSha: string, summary: string, detail: Record<string, unknown>) => {
    try {
      await auditRecord({ organizationId: organizationId as OrganizationId, actorUserId: userId as UserId, action: "governance.update", outcome: "success", entityRef: `blocked_release:${String(detail.id ?? "")}`, correlationId: randomUUID() as CorrelationId, detail: { kind, repositoryFullName, commitSha, ...detail } });
    } catch { /* best-effort */ }
    await appendAuditEvent(prisma as unknown as AuditEventRepo, { organizationId, kind, subjectKind: "repository", subjectId: repositoryFullName, outcome: "ok", summary, actorUserId: userId, detailJson: { repositoryFullName, commitSha, ...detail } }).catch(() => undefined);
  };

  try {
    if (field("action") === "unblock") {
      const id = field("id");
      if (!/^[a-z0-9]{1,40}$/.test(id)) return back("invalid");
      const row = await prisma.blockedRelease.findFirst({ where: { id, organizationId, unblockedAt: null }, select: { id: true, repositoryFullName: true, commitSha: true } });
      if (!row) return back("not_found");
      await prisma.blockedRelease.update({ where: { id: row.id }, data: { unblockedAt: new Date(), unblockedByUserId: userId } });
      await audit("release.unblocked", row.repositoryFullName, row.commitSha, `Unblocked ${row.repositoryFullName}@${row.commitSha.slice(0, 12)}: it can be deployed again`, { id: row.id });
      return back("unblocked");
    }

    const commitSha = field("commitSha").toLowerCase();
    const reason = field("reason");
    const [owner, name] = field("repository").split("/");
    if (!owner || !name || !SHA.test(commitSha) || reason.length < 3 || reason.length > 300 || /[\u0000-\u001f]/.test(reason)) return back("invalid");
    const [repository, count] = await Promise.all([
      prisma.repository.findFirst({ where: { organizationId, provider: "github", remoteOwner: { equals: owner, mode: "insensitive" }, remoteName: { equals: name, mode: "insensitive" } }, select: { remoteOwner: true, remoteName: true } }),
      prisma.blockedRelease.count({ where: { organizationId, unblockedAt: null } }),
    ]);
    if (!repository) return back("invalid");
    if (count >= MAX_ACTIVE_BLOCKS) return back("limit");
    const repositoryFullName = `${repository.remoteOwner}/${repository.remoteName}`.toLowerCase();
    // Re-blocking a commit that was unblocked reuses its record.
    const row = await prisma.blockedRelease.upsert({
      where: { organizationId_repositoryFullName_commitSha: { organizationId, repositoryFullName, commitSha } },
      create: { organizationId, repositoryFullName, commitSha, reason, blockedByUserId: userId },
      update: { reason, blockedByUserId: userId, createdAt: new Date(), unblockedAt: null, unblockedByUserId: null },
      select: { id: true },
    });
    await audit("release.blocked", repositoryFullName, commitSha, `Blocked ${repositoryFullName}@${commitSha.slice(0, 12)} from deployment: ${reason}`, { id: row.id, reason });
    return back("blocked");
  } catch {
    return back("unavailable");
  }
}
