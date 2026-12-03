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
import { MAX_GIT_TRIGGERS, validateGitTrigger } from "@/lib/releaseops/gitDeployTriggers";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * POST (form) — create or delete a Git trigger: deploy a repository to one environment when a branch
 * receives a push, or when a named workflow succeeds on it, through a chosen API key as that key's owner.
 * Owners and admins only, because a trigger deploys without anyone pressing a button.
 * Fields: action=create, repository, branch, environmentId, event (push | workflow_success),
 * workflowName?, apiKeyId — or action=delete, id. Redirects back to Services with the result.
 */
export async function POST(req: NextRequest) {
  if (!isSameOriginRequest(req)) return NextResponse.json({ ok: false, error: "invalid_request_origin" }, { status: 403 });
  const c = await currentContext();
  if (!c.isAuthenticated || !c.organizationId || !c.userId) return NextResponse.json({ ok: false, error: "auth_required" }, { status: 401 });
  if (!isAdminOrOwner({ email: c.email, roles: c.roles })) return NextResponse.json({ ok: false, error: "workspace_admin_required" }, { status: 403 });
  const organizationId = String(c.organizationId), userId = String(c.userId);
  const back = (result: string) => {
    const url = publicUrl("/control/services", req);
    url.searchParams.set("trigger", result);
    url.hash = "git-triggers";
    return NextResponse.redirect(url, 303);
  };
  let form: FormData;
  try { form = await req.formData(); } catch { return back("invalid"); }
  const field = (name: string) => { const v = form.get(name); return typeof v === "string" ? v.trim() : ""; };
  const audit = async (kind: string, detail: Record<string, unknown>) => {
    try {
      await auditRecord({ organizationId: organizationId as OrganizationId, actorUserId: userId as UserId, action: "governance.update", outcome: "success", entityRef: `git_trigger:${String(detail.id ?? "")}`, correlationId: randomUUID() as CorrelationId, detail: { kind, ...detail } });
    } catch { /* best-effort */ }
  };

  try {
    if (field("action") === "delete") {
      const id = field("id");
      if (!/^[a-z0-9]{1,40}$/.test(id)) return back("invalid");
      const removed = await prisma.pushDeployTrigger.deleteMany({ where: { id, organizationId } });
      if (removed.count === 0) return back("not_found");
      await audit("git_trigger.delete", { id });
      return back("deleted");
    }

    const workflowName = field("workflowName") || null;
    const draft = { repositoryFullName: field("repository"), branch: field("branch"), event: field("event"), workflowName: field("event") === "workflow_success" ? workflowName : null };
    if (validateGitTrigger(draft).length) return back("invalid");
    const [owner, name] = draft.repositoryFullName.split("/");
    const environmentId = field("environmentId"), apiKeyId = field("apiKeyId");
    const [repository, environment, key, count] = await Promise.all([
      prisma.repository.findFirst({ where: { organizationId, provider: "github", remoteOwner: { equals: owner, mode: "insensitive" }, remoteName: { equals: name, mode: "insensitive" } }, select: { remoteOwner: true, remoteName: true } }),
      environmentId ? prisma.environment.findFirst({ where: { id: environmentId, organizationId }, select: { id: true } }) : null,
      apiKeyId ? prisma.apiKey.findFirst({ where: { id: apiKeyId, organizationId }, select: { id: true, revokedAt: true, expiresAt: true, scopes: true } }) : null,
      prisma.pushDeployTrigger.count({ where: { organizationId } }),
    ]);
    if (!repository || !environment) return back("invalid");
    const scopes = Array.isArray(key?.scopes) ? (key!.scopes as unknown[]).filter((s): s is string => typeof s === "string") : [];
    if (!key || key.revokedAt !== null || (key.expiresAt && key.expiresAt <= new Date()) || !hasExplicitDeployScope(scopes)) return back("key_unusable");
    if (count >= MAX_GIT_TRIGGERS) return back("limit");
    try {
      const row = await prisma.pushDeployTrigger.create({
        data: { organizationId, repositoryFullName: `${repository.remoteOwner}/${repository.remoteName}`, branch: draft.branch, environmentId: environment.id, event: draft.event, workflowName: draft.workflowName, apiKeyId: key.id, createdByUserId: userId },
        select: { id: true },
      });
      await audit("git_trigger.create", { id: row.id, repository: `${repository.remoteOwner}/${repository.remoteName}`, branch: draft.branch, environmentId: environment.id, event: draft.event, workflowName: draft.workflowName, apiKeyId: key.id });
      return back("created");
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") return back("exists");
      throw err;
    }
  } catch {
    return back("unavailable");
  }
}
