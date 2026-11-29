import { NextResponse, type NextRequest } from "next/server";
import { prisma } from "@/lib/db";
import { resolveRequestDesktopSession } from "@/lib/desktop/resolveRequestDesktopSession";
import { chatApprovalDeps } from "@/lib/chat/chatApprovalDeps";
import { createLinkCode, type ChatProvider } from "@/lib/chat/chatApprovalService";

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
  const [links, channels, slackTenant, teamsTenant] = await Promise.all([
    prisma.chatIdentityLink.findMany({ where: { organizationId, userId, revokedAt: null }, select: { provider: true, externalUserId: true, createdAt: true } }),
    prisma.chatApprovalChannel.findMany({ where: { organizationId }, select: { provider: true, channelId: true } }),
    chatApprovalDeps.connectedTenant(organizationId, "slack"),
    chatApprovalDeps.connectedTenant(organizationId, "teams"),
  ]);
  const linked = (p: string) => links.filter((l) => l.provider === p).map((l) => ({ externalUserId: l.externalUserId, linkedAt: l.createdAt.toISOString() }));
  const channel = (p: string) => channels.find((c) => c.provider === p)?.channelId ?? null;
  return NextResponse.json({ ok: true, data: {
    slack: { configured: Boolean(process.env.SLACK_SIGNING_SECRET), connected: Boolean(slackTenant), channelId: channel("slack"), linked: linked("slack") },
    teams: { configured: Boolean(process.env.TEAMS_BOT_APP_ID && process.env.TEAMS_BOT_APP_PASSWORD), tenantBound: Boolean(teamsTenant), channelSet: Boolean(channel("teams")), linked: linked("teams") },
    canManageChannel: s.role === "owner" || s.role === "admin",
  } }, { headers: noStore });
}

const providerOf = (v: unknown): ChatProvider | null => (v === "slack" || v === "teams" ? v : null);

/** A one-time code to type in Slack (`/v19 link CODE`) or to the V19 bot in Teams (`link CODE`). Valid for ten minutes. */
export async function POST(request: NextRequest) {
  const s = await session(request);
  if (!s) return NextResponse.json({ ok: false, error: "desktop_session_required" }, { status: 401 });
  const body = (await request.json().catch(() => ({}))) as { provider?: unknown };
  const provider = body.provider === undefined ? "slack" : providerOf(body.provider);
  if (!provider) return NextResponse.json({ ok: false, error: "invalid_provider" }, { status: 400 });
  const { code, expiresAt } = await createLinkCode(chatApprovalDeps, { organizationId: String(s.organizationId), userId: String(s.userId), provider });
  return NextResponse.json({ ok: true, data: { code, expiresAt: expiresAt.toISOString(), command: provider === "slack" ? `/v19 link ${code}` : `link ${code}` } }, { headers: noStore });
}

/** Removes this person's links for one chat (?provider=slack|teams, default slack) in this workspace. */
export async function DELETE(request: NextRequest) {
  const s = await session(request);
  if (!s) return NextResponse.json({ ok: false, error: "desktop_session_required" }, { status: 401 });
  const provider = providerOf(request.nextUrl.searchParams.get("provider") ?? "slack");
  if (!provider) return NextResponse.json({ ok: false, error: "invalid_provider" }, { status: 400 });
  const organizationId = String(s.organizationId), userId = String(s.userId);
  const links = await prisma.chatIdentityLink.findMany({ where: { organizationId, userId, provider, revokedAt: null }, select: { externalTenantId: true, externalUserId: true } });
  for (const l of links) await chatApprovalDeps.revokeLink({ provider, externalTenantId: l.externalTenantId, externalUserId: l.externalUserId });
  return NextResponse.json({ ok: true, data: { removed: links.length } }, { headers: noStore });
}
