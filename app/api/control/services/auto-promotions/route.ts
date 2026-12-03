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
import { MAX_AUTO_PROMOTIONS, validateAutoPromotion } from "@/lib/releaseops/autoPromotion";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * POST (form) — create or delete an automatic promotion rule: when a repository's deployment to one
 * environment succeeds, deploy that same commit to another after an optional soak time, through a chosen
 * API key as that key's owner. Owners and admins only, because a rule deploys without anyone pressing a
 * button. Fields: action=create, repository, fromEnvironmentId, toEnvironmentId, soakMinutes, apiKeyId —
 * or action=delete, id. Redirects back to Services with the result.
 */
export async function POST(req: NextRequest) {
  if (!isSameOriginRequest(req)) return NextResponse.json({ ok: false, error: "invalid_request_origin" }, { status: 403 });
  const c = await currentContext();
  if (!c.isAuthenticated || !c.organizationId || !c.userId) return NextResponse.json({ ok: false, error: "auth_required" }, { status: 401 });
  if (!isAdminOrOwner({ email: c.email, roles: c.roles })) return NextResponse.json({ ok: false, error: "workspace_admin_required" }, { status: 403 });
  const organizationId = String(c.organizationId), userId = String(c.userId);
  const back = (result: string) => {
    const url = publicUrl("/control/services", req);
    url.searchParams.set("promotion", result);
    url.hash = "auto-promotion";
    return NextResponse.redirect(url, 303);
  };
  let form: FormData;
  try { form = await req.formData(); } catch { return back("invalid"); }
  const field = (name: string) => { const v = form.get(name); return typeof v === "string" ? v.trim() : ""; };
  const audit = async (kind: string, detail: Record<string, unknown>) => {
    try {
      await auditRecord({ organizationId: organizationId as OrganizationId, actorUserId: userId as UserId, action: "governance.update", outcome: "success", entityRef: `auto_promotion:${String(detail.id ?? "")}`, correlationId: randomUUID() as CorrelationId, detail: { kind, ...detail } });
    } catch { /* best-effort */ }
  };

  try {
    if (field("action") === "delete") {
      const id = field("id");
      if (!/^[a-z0-9]{1,40}$/.test(id)) return back("invalid");
      const removed = await prisma.autoPromotionRule.deleteMany({ where: { id, organizationId } });
      if (removed.count === 0) return back("not_found");
      await audit("auto_promotion.delete", { id });
      return back("deleted");
    }

    const draft = { fromEnvironmentId: field("fromEnvironmentId"), toEnvironmentId: field("toEnvironmentId"), soakMinutes: field("soakMinutes") || "0" };
    if (validateAutoPromotion(draft).length) return back("invalid");
    const [owner, name] = field("repository").split("/");
    if (!owner || !name) return back("invalid");
    const apiKeyId = field("apiKeyId");
    const [repository, environments, key, count] = await Promise.all([
      prisma.repository.findFirst({ where: { organizationId, provider: "github", remoteOwner: { equals: owner, mode: "insensitive" }, remoteName: { equals: name, mode: "insensitive" } }, select: { remoteOwner: true, remoteName: true } }),
      prisma.environment.findMany({ where: { organizationId, id: { in: [draft.fromEnvironmentId, draft.toEnvironmentId] } }, select: { id: true } }),
      apiKeyId ? prisma.apiKey.findFirst({ where: { id: apiKeyId, organizationId }, select: { id: true, revokedAt: true, expiresAt: true, scopes: true } }) : null,
      prisma.autoPromotionRule.count({ where: { organizationId } }),
    ]);
    if (!repository || environments.length !== 2) return back("invalid");
    const scopes = Array.isArray(key?.scopes) ? (key!.scopes as unknown[]).filter((s): s is string => typeof s === "string") : [];
    if (!key || key.revokedAt !== null || (key.expiresAt && key.expiresAt <= new Date()) || !hasExplicitDeployScope(scopes)) return back("key_unusable");
    if (count >= MAX_AUTO_PROMOTIONS) return back("limit");
    const repositoryFullName = `${repository.remoteOwner}/${repository.remoteName}`;
    const soakMinutes = Number(draft.soakMinutes);
    try {
      const row = await prisma.autoPromotionRule.create({
        data: { organizationId, repositoryFullName, fromEnvironmentId: draft.fromEnvironmentId, toEnvironmentId: draft.toEnvironmentId, soakMinutes, apiKeyId: key.id, createdByUserId: userId },
        select: { id: true },
      });
      await audit("auto_promotion.create", { id: row.id, repository: repositoryFullName, fromEnvironmentId: draft.fromEnvironmentId, toEnvironmentId: draft.toEnvironmentId, soakMinutes, apiKeyId: key.id });
      return back("created");
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") return back("exists");
      throw err;
    }
  } catch {
    return back("unavailable");
  }
}
