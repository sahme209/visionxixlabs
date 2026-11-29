/** DELETE /api/desktop/enterprise/[id]/workspaces/[organizationId] — the workspace's owner leaves ("current"), or an enterprise admin removes it. */
import type { NextRequest } from "next/server";
import { unlinkWorkspace } from "@/lib/enterprise/enterpriseService";
import { enterpriseDb, enterpriseSession, respond, unauthorized } from "@/lib/enterprise/enterpriseRoute";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function DELETE(request: NextRequest, { params }: { params: Promise<{ id: string; organizationId: string }> }) {
  const s = await enterpriseSession(request, "DELETE /api/desktop/enterprise/[id]/workspaces/[organizationId]");
  if (!s) return unauthorized();
  return respond(await unlinkWorkspace(enterpriseDb(), { userId: s.userId, organizationId: s.organizationId, workspaceRole: s.role, targetOrganizationId: (await params).organizationId === "current" ? s.organizationId : (await params).organizationId }));
}
