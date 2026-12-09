/**
 * /api/control/api-keys/{id} — a workspace owner/admin manages one of this workspace's keys.
 *   DELETE — revoke it.
 *   PATCH  — set the addresses it may be used from ({ allowedIps }, empty = any address). A list that
 *            would shut out an address the key was called from in the last 7 days is refused
 *            (`would_block_recent_caller`, with those addresses) unless { confirm: true }; when the
 *            call records can't be read that check can't pass, so it is refused the same way.
 */
import { isSameOriginRequest } from "@/lib/auth/requestOrigin";
import { NextResponse, type NextRequest } from "next/server";
import { currentContext } from "@/lib/auth/currentContext";
import { prisma } from "@/lib/db";
import { authorizedForOrganization } from "@/lib/axiom/workspaceAuthority";
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";
import { ipAllowed, parseAllowedCidrs } from "@/lib/security/ipAllowlist";
import { addressesShutOut } from "@/lib/security/keySources";
import { readKeySourceCalls } from "@/lib/security/keySourcesFacts";

export const dynamic = "force-dynamic";

export async function DELETE(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  if (!isSameOriginRequest(req)) return NextResponse.json({ ok: false, error: "cross_origin_refused" }, { status: 403 });
  const c = await currentContext();
  if (!c.isAuthenticated || !c.organizationId || !c.sessionUserId) return NextResponse.json({ ok: false, error: "sign_in_required" }, { status: 401 });
  const organizationId = String(c.organizationId);
  if (!await authorizedForOrganization(String(c.sessionUserId), organizationId, true)) return NextResponse.json({ ok: false, error: "owner_or_admin_required" }, { status: 403 });
  const { id } = await ctx.params;
  // Scoped to this workspace: another workspace's key id revokes nothing.
  const saved = await prisma.apiKey.updateMany({ where: { id, organizationId, revokedAt: null }, data: { revokedAt: new Date(), revokedReason: "revoked_by_workspace_admin" } });
  // Revoking an agent's key also cancels what it asked for and hasn't started: pending requests are rejected
  // and approved-but-unreported ones can no longer proceed.
  if (saved.count === 1) await prisma.agentGatewayRequest.updateMany({ where: { organizationId, apiKeyId: id, status: { in: ["pending", "approved"] }, outcome: null }, data: { status: "rejected", decisionNote: "Cancelled: the agent's API key was revoked." } }).catch(() => undefined);
  if (saved.count !== 1) return NextResponse.json({ ok: false, error: "not_found" }, { status: 404 });
  try { await appendAuditEvent(prisma as unknown as AuditEventRepo, { organizationId, kind: "api_key.revoked", subjectKind: "api_key", subjectId: id, summary: "Workspace admin revoked an API key", actorUserId: String(c.sessionUserId) }); } catch { /* best-effort */ }
  return NextResponse.json({ ok: true, revoked: true });
}

export async function PATCH(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  if (!isSameOriginRequest(req)) return NextResponse.json({ ok: false, error: "cross_origin_refused" }, { status: 403 });
  const c = await currentContext();
  if (!c.isAuthenticated || !c.organizationId || !c.sessionUserId) return NextResponse.json({ ok: false, error: "sign_in_required" }, { status: 401 });
  const organizationId = String(c.organizationId);
  if (!await authorizedForOrganization(String(c.sessionUserId), organizationId, true)) return NextResponse.json({ ok: false, error: "owner_or_admin_required" }, { status: 403 });
  const { id } = await ctx.params;
  const body = await req.json().catch(() => null) as Record<string, unknown> | null;
  const parsed = parseAllowedCidrs(body?.allowedIps);
  if (!parsed.ok) return NextResponse.json(parsed, { status: 400 });
  const now = new Date();
  const key = await prisma.apiKey.findFirst({ where: { id, organizationId, revokedAt: null }, select: { id: true, name: true, allowedCidrs: true, expiresAt: true } });
  if (!key || (key.expiresAt && key.expiresAt.getTime() <= now.getTime())) return NextResponse.json({ ok: false, error: "not_found" }, { status: 404 });
  if (parsed.cidrs.length > 0 && body?.confirm !== true) {
    const calls = await readKeySourceCalls(organizationId, now, id);
    if (!calls) return NextResponse.json({ ok: false, error: "would_block_recent_caller", blocked: null }, { status: 409 });
    const blocked = addressesShutOut(parsed.cidrs, calls.get(id) ?? [], now.getTime(), ipAllowed);
    if (blocked.length > 0) return NextResponse.json({ ok: false, error: "would_block_recent_caller", blocked }, { status: 409 });
  }
  // Compare-and-swap on the list read above, so two people editing at once can't silently overwrite each other.
  const saved = await prisma.apiKey.updateMany({ where: { id, organizationId, revokedAt: null, allowedCidrs: { equals: key.allowedCidrs } }, data: { allowedCidrs: parsed.cidrs } });
  if (saved.count !== 1) return NextResponse.json({ ok: false, error: "changed_meanwhile" }, { status: 409 });
  const removed = key.allowedCidrs.length > 0 && parsed.cidrs.length === 0;
  const summary = parsed.cidrs.length === 0
    ? `API key "${key.name}" can now be used from any address`
    : `API key "${key.name}" can now be used only from ${parsed.cidrs.join(", ")}`;
  try { await appendAuditEvent(prisma as unknown as AuditEventRepo, { organizationId, kind: removed ? "api_key.allow_list_removed" : "api_key.allow_list_changed", subjectKind: "api_key", subjectId: id, summary, detailJson: { from: key.allowedCidrs, to: parsed.cidrs, confirmed: body?.confirm === true }, actorUserId: String(c.sessionUserId) }); } catch { /* best-effort */ }
  return NextResponse.json({ ok: true, allowedCidrs: parsed.cidrs });
}
