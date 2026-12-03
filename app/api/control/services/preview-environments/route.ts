import { randomUUID } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { Prisma } from "@/lib/prismaClient";
import { publicUrl } from "@/lib/http/publicUrl";
import { currentContext } from "@/lib/auth/currentContext";
import { isAdminOrOwner } from "@/lib/auth/platformAdmin";
import { isSameOriginRequest } from "@/lib/auth/requestOrigin";
import { prisma } from "@/lib/db";
import { record as auditRecord } from "@/lib/audit/secureAudit";
import type { CorrelationId, OrganizationId, UserId } from "@/lib/domain/ids";
import { hasExplicitDeployScope } from "@/lib/desktop/apiKeyDeployAuthority";
import { DEFAULT_MAX_ACTIVE, DEFAULT_TTL_HOURS, MAX_PREVIEW_RULES, validatePreviewRule } from "@/lib/releaseops/previewEnvironments";
import { closeRulePreviews } from "@/lib/releaseops/previewEnvironmentsServer";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * POST (form) — create or delete a preview environment rule: each same-repository pull request in a
 * repository gets its own dev environment, deployed by the repository's workflow through a chosen API key
 * as that key's owner. Owners and admins only, because a rule creates environments and deploys without
 * anyone pressing a button. Fields: action=create, repository, workflowFile, requiredLabel, ttlHours,
 * maxActive, apiKeyId — or action=delete, id (its open previews close). Redirects back to Services.
 */
export async function POST(req: NextRequest) {
  if (!isSameOriginRequest(req)) return NextResponse.json({ ok: false, error: "invalid_request_origin" }, { status: 403 });
  const c = await currentContext();
  if (!c.isAuthenticated || !c.organizationId || !c.userId) return NextResponse.json({ ok: false, error: "auth_required" }, { status: 401 });
  if (!isAdminOrOwner({ email: c.email, roles: c.roles })) return NextResponse.json({ ok: false, error: "workspace_admin_required" }, { status: 403 });
  const organizationId = String(c.organizationId), userId = String(c.userId);
  const back = (result: string) => {
    const url = publicUrl("/control/services", req);
    url.searchParams.set("preview", result);
    url.hash = "preview-environments";
    return NextResponse.redirect(url, 303);
  };
  let form: FormData;
  try { form = await req.formData(); } catch { return back("invalid"); }
  const field = (name: string) => { const v = form.get(name); return typeof v === "string" ? v.trim() : ""; };
  const audit = async (kind: string, detail: Record<string, unknown>) => {
    try {
      await auditRecord({ organizationId: organizationId as OrganizationId, actorUserId: userId as UserId, action: "governance.update", outcome: "success", entityRef: `preview_rule:${String(detail.id ?? "")}`, correlationId: randomUUID() as CorrelationId, detail: { kind, ...detail } });
    } catch { /* best-effort */ }
  };

  try {
    if (field("action") === "delete") {
      const id = field("id");
      if (!/^[a-z0-9]{1,40}$/.test(id)) return back("invalid");
      const removed = await prisma.previewEnvironmentRule.deleteMany({ where: { id, organizationId } });
      if (removed.count === 0) return back("not_found");
      const closed = await closeRulePreviews(organizationId, id).catch(() => 0);
      await audit("preview_rule.delete", { id, closedPreviews: closed });
      return back("deleted");
    }

    const draft = { workflowFile: field("workflowFile"), requiredLabel: field("requiredLabel"), ttlHours: field("ttlHours") || String(DEFAULT_TTL_HOURS), maxActive: field("maxActive") || String(DEFAULT_MAX_ACTIVE) };
    if (validatePreviewRule(draft).length) return back("invalid");
    const [owner, name] = field("repository").split("/");
    if (!owner || !name) return back("invalid");
    const apiKeyId = field("apiKeyId");
    const [repository, key, count] = await Promise.all([
      prisma.repository.findFirst({ where: { organizationId, provider: "github", remoteOwner: { equals: owner, mode: "insensitive" }, remoteName: { equals: name, mode: "insensitive" } }, select: { remoteOwner: true, remoteName: true } }),
      apiKeyId ? prisma.apiKey.findFirst({ where: { id: apiKeyId, organizationId }, select: { id: true, revokedAt: true, expiresAt: true, scopes: true } }) : null,
      prisma.previewEnvironmentRule.count({ where: { organizationId } }),
    ]);
    if (!repository) return back("invalid");
    const scopes = Array.isArray(key?.scopes) ? (key!.scopes as unknown[]).filter((s): s is string => typeof s === "string") : [];
    if (!key || key.revokedAt !== null || (key.expiresAt && key.expiresAt <= new Date()) || !hasExplicitDeployScope(scopes)) return back("key_unusable");
    if (count >= MAX_PREVIEW_RULES) return back("limit");
    const repositoryFullName = `${repository.remoteOwner}/${repository.remoteName}`;
    const workflowFile = draft.workflowFile.replace(/^\/?\.github\/workflows\//, "");
    try {
      const row = await prisma.previewEnvironmentRule.create({
        data: { organizationId, repositoryFullName, workflowFile, apiKeyId: key.id, requiredLabel: draft.requiredLabel || null, ttlHours: Number(draft.ttlHours), maxActive: Number(draft.maxActive), createdByUserId: userId },
        select: { id: true },
      });
      await audit("preview_rule.create", { id: row.id, repository: repositoryFullName, workflowFile, requiredLabel: draft.requiredLabel || null, ttlHours: Number(draft.ttlHours), maxActive: Number(draft.maxActive), apiKeyId: key.id });
      return back("created");
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") return back("exists");
      throw err;
    }
  } catch {
    return back("unavailable");
  }
}
