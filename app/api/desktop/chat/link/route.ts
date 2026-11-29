import { NextResponse, type NextRequest } from "next/server";
import { prisma } from "@/lib/db";
import { resolveRequestDesktopSession } from "@/lib/desktop/resolveRequestDesktopSession";
import { chatApprovalDeps } from "@/lib/chat/chatApprovalDeps";
import { createLinkCode } from "@/lib/chat/chatApprovalService";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const noStore = { "Cache-Control": "private, no-store" };

async function session(request: NextRequest) {
  return resolveRequestDesktopSession(request, { requiredScope: "pipeline:read", route: "/api/desktop/chat/link", allowApiKey: false, requireWorkspaceMembership: true });
}

/** This person's chat links and whether Slack approvals are ready in this workspace. */
export async function GET(request: NextRequest) {
  const s = await session(request);
  if (!s) return NextResponse.json({ ok: false, error: "desktop_session_required" }, { status: 401 });
  const organizationId = String(s.organizationId), userId = String(s.userId);
  const [links, channel, connectedTenant] = await Promise.all([
    prisma.chatIdentityLink.findMany({ where: { organizationId, userId, revokedAt: null }, select: { provider: true, externalUserId: true, createdAt: true } }),
    prisma.chatApprovalChannel.findUnique({ where: { organizationId_provider: { organizationId, provider: "slack" } }, select: { channelId: true } }),
    chatApprovalDeps.connectedTenant(organizationId, "slack"),
  ]);
  return NextResponse.json({ ok: true, data: {
    slack: { configured: Boolean(process.env.SLACK_SIGNING_SECRET), connected: Boolean(connectedTenant), channelId: channel?.channelId ?? null, linked: links.filter((l) => l.provider === "slack").map((l) => ({ externalUserId: l.externalUserId, linkedAt: l.createdAt.toISOString() })) },
    canManageChannel: s.role === "owner" || s.role === "admin",
  } }, { headers: noStore });
}

/** A one-time code to type in Slack as `/v19 link CODE`. Valid for ten minutes. */
export async function POST(request: NextRequest) {
  const s = await session(request);
  if (!s) return NextResponse.json({ ok: false, error: "desktop_session_required" }, { status: 401 });
  const { code, expiresAt } = await createLinkCode(chatApprovalDeps, { organizationId: String(s.organizationId), userId: String(s.userId), provider: "slack" });
  return NextResponse.json({ ok: true, data: { code, expiresAt: expiresAt.toISOString(), command: `/v19 link ${code}` } }, { headers: noStore });
}

/** Removes this person's Slack links in this workspace. */
export async function DELETE(request: NextRequest) {
  const s = await session(request);
  if (!s) return NextResponse.json({ ok: false, error: "desktop_session_required" }, { status: 401 });
  const organizationId = String(s.organizationId), userId = String(s.userId);
  const links = await prisma.chatIdentityLink.findMany({ where: { organizationId, userId, provider: "slack", revokedAt: null }, select: { provider: true, externalTenantId: true, externalUserId: true } });
  for (const l of links) await chatApprovalDeps.revokeLink({ provider: "slack", externalTenantId: l.externalTenantId, externalUserId: l.externalUserId });
  return NextResponse.json({ ok: true, data: { removed: links.length } }, { headers: noStore });
}
