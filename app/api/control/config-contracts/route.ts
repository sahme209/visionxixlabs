/**
 * DELETE /api/control/config-contracts?target=…  — a workspace OWNER, signed in, removes a config contract.
 * Removing (or loosening) a contract switches off a safety control, so API keys and agents can't; a person
 * does it here, and it is audited.
 */
import { NextResponse, type NextRequest } from "next/server";
import { currentContext } from "@/lib/auth/currentContext";
import { isSameOriginRequest } from "@/lib/auth/requestOrigin";
import { prisma } from "@/lib/db";
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";

export const dynamic = "force-dynamic";
const noStore = { "Cache-Control": "private, no-store" };

export async function DELETE(req: NextRequest): Promise<NextResponse> {
  if (!isSameOriginRequest(req)) return NextResponse.json({ ok: false, error: "cross_origin_refused" }, { status: 403, headers: noStore });
  const c = await currentContext();
  if (!c.isAuthenticated || !c.organizationId || !c.userId) return NextResponse.json({ ok: false, error: "workspace_membership_required" }, { status: 403, headers: noStore });
  if (!c.roles.includes("owner")) return NextResponse.json({ ok: false, error: "workspace_owner_required" }, { status: 403, headers: noStore });
  const target = (req.nextUrl.searchParams.get("target") ?? "").trim();
  if (!target || target.length > 300) return NextResponse.json({ ok: false, error: "invalid_target" }, { status: 422, headers: noStore });
  const organizationId = String(c.organizationId);
  try {
    const previous = await prisma.configContract.findUnique({ where: { organizationId_target: { organizationId, target } } });
    if (!previous) return NextResponse.json({ ok: false, error: "config_contract_not_found" }, { status: 404, headers: noStore });
    await prisma.configContract.delete({ where: { organizationId_target: { organizationId, target } } });
    await appendAuditEvent(prisma as unknown as AuditEventRepo, { organizationId, kind: "config_contract.removed", subjectKind: "config_contract", subjectId: target, outcome: "ok", summary: `Removed the config contract for ${target}`, actorUserId: String(c.userId), detailJson: { target, before: { ...previous, updatedAt: previous.updatedAt.toISOString(), createdAt: previous.createdAt.toISOString() } } }).catch(() => false);
    return NextResponse.json({ ok: true, data: { removed: target } }, { headers: noStore });
  } catch {
    return NextResponse.json({ ok: false, error: "config_contracts_unavailable" }, { status: 503, headers: noStore });
  }
}
