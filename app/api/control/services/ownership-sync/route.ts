import { randomUUID } from "node:crypto";
import { publicUrl } from "@/lib/http/publicUrl";
import { NextResponse, type NextRequest } from "next/server";
import { currentContext } from "@/lib/auth/currentContext";
import { isSameOriginRequest } from "@/lib/auth/requestOrigin";
import { prisma } from "@/lib/db";
import { record as auditRecord } from "@/lib/audit/secureAudit";
import type { CorrelationId, OrganizationId, UserId } from "@/lib/domain/ids";
import { resolveTenantScopedToken } from "@/lib/connectors/github/resolveTenantScopedToken";
import { getFile } from "@/lib/connectors/github/githubWriteClient";
import { syncOwnership } from "@/lib/integrations/backstage/ownershipSync";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 60;

/**
 * POST — reads catalog-info.yaml and CODEOWNERS from each connected GitHub repository's default branch
 * and records owner, system, lifecycle and CODEOWNERS presence. Owners, admins and operators only.
 * Read-only on GitHub. Redirects back to Services with a summary.
 */
export async function POST(req: NextRequest) {
  if (!isSameOriginRequest(req)) return NextResponse.json({ ok: false, error: "invalid_request_origin" }, { status: 403 });
  const c = await currentContext();
  if (!c.isAuthenticated || !c.organizationId || !c.userId) return NextResponse.json({ ok: false, error: "auth_required" }, { status: 401 });
  if (!c.roles.some((r) => ["owner", "admin", "operator"].includes(String(r).toLowerCase()))) return NextResponse.json({ ok: false, error: "forbidden_role" }, { status: 403 });
  const organizationId = String(c.organizationId);
  const repos = await prisma.repository.findMany({ where: { organizationId, provider: "github" }, take: 200, select: { id: true, remoteOwner: true, remoteName: true, defaultBranch: true } });
  const tokens = new Map<string, Promise<{ ok: true; token: string } | { ok: false; error: string }>>();
  const tokenFor = (owner: string, repo: string) => {
    const key = `${owner}/${repo}`;
    if (!tokens.has(key)) tokens.set(key, resolveTenantScopedToken(organizationId, { owner, repo }) as Promise<{ ok: true; token: string } | { ok: false; error: string }>);
    return tokens.get(key)!;
  };
  const result = await syncOwnership({
    now: () => new Date(),
    async readFile(repo, path) {
      const [owner, name] = repo.fullName.split("/");
      const t = await tokenFor(owner, name);
      if (!t.ok) return { ok: false, error: t.error };
      const f = await getFile({ owner, repo: name, branch: repo.defaultBranch, path, installationToken: t.token });
      return f.ok ? { ok: true, content: f.data.content } : { ok: false, error: f.error };
    },
    async save(id, v) {
      await prisma.repository.updateMany({ where: { id, organizationId }, data: { catalogOwner: v.catalog?.owner ?? null, catalogSystem: v.catalog?.system ?? null, catalogLifecycle: v.catalog?.lifecycle ?? null, codeownersPresent: v.codeownersPresent, ownershipSyncedAt: v.syncedAt } });
    },
  }, repos.map((r) => ({ id: r.id, fullName: `${r.remoteOwner}/${r.remoteName}`, defaultBranch: r.defaultBranch })));
  try {
    await auditRecord({ organizationId: organizationId as OrganizationId, actorUserId: String(c.userId) as UserId, action: "governance.update", outcome: "success", entityRef: "services:ownership_sync", correlationId: randomUUID() as CorrelationId, detail: { ...result } });
  } catch { /* best-effort */ }
  const back = publicUrl("/control/services", req);
  back.searchParams.set("ownership", `${result.scanned}-${result.withCatalog}-${result.withCodeowners}-${result.unreadable}`);
  return NextResponse.redirect(back, 303);
}
