/**
 * PUT /api/desktop/workspace/name — name the workspace (the company name people see).
 * Body: { name: string } (2–80 characters). Owners and admins only; audited.
 */
import { NextResponse, type NextRequest } from "next/server";
import { resolveRequestDesktopSession } from "@/lib/desktop/resolveRequestDesktopSession";
import { prisma } from "@/lib/db";
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";
import { normalizeWorkspaceName, WORKSPACE_NAME_MAX } from "@/lib/workspace/workspaceNames";

export const dynamic = "force-dynamic";
const noStore = { "Cache-Control": "private, no-store" };

export async function PUT(request: NextRequest): Promise<Response> {
  const session = await resolveRequestDesktopSession(request, { requiredScope: "pipeline:read", route: "PUT /api/desktop/workspace/name", allowApiKey: false, requireWorkspaceAdmin: true, requiredCapability: "members:manage" });
  if (!session) return NextResponse.json({ ok: false, error: "workspace_admin_required" }, { status: 403, headers: noStore });
  const body = await request.json().catch(() => null) as { name?: unknown } | null;
  const name = normalizeWorkspaceName(body?.name);
  if (!name) return NextResponse.json({ ok: false, error: "workspace_name_invalid", message: `Use 2 to ${WORKSPACE_NAME_MAX} characters.` }, { status: 422, headers: noStore });
  const organizationId = String(session.organizationId);
  let before: string | null = null;
  try {
    before = (await prisma.workspaceProfile.findUnique({ where: { organizationId }, select: { name: true } }))?.name ?? null;
    await prisma.workspaceProfile.upsert({ where: { organizationId }, create: { organizationId, name, updatedBy: String(session.userId) }, update: { name, updatedBy: String(session.userId) } });
  } catch {
    return NextResponse.json({ ok: false, error: "workspace_name_unavailable" }, { status: 503, headers: noStore });
  }
  await appendAuditEvent(prisma as unknown as AuditEventRepo, { organizationId, kind: "workspace.renamed", subjectKind: "workspace", subjectId: organizationId, summary: before ? `Renamed the workspace from ${before} to ${name}` : `Named the workspace ${name}`, actorUserId: String(session.userId), detailJson: { before, after: name } }).catch(() => undefined);
  return NextResponse.json({ ok: true, data: { name } }, { headers: noStore });
}
