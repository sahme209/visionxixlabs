import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { record as recordAudit } from "@/lib/audit/secureAudit";
import { id as idFactory } from "@/lib/domain/ids";
import { resolveRequestDesktopSession } from "@/lib/desktop/resolveRequestDesktopSession";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const body = z.object({ channelId: z.string().regex(/^[CG][A-Z0-9]{6,20}$/).nullable() }).strict();

/** Owners and admins choose the Slack channel where approval requests are posted (null turns posting off). */
export async function PUT(request: NextRequest) {
  const s = await resolveRequestDesktopSession(request, { requiredScope: "pipeline:read", route: "/api/desktop/chat/channel", allowApiKey: false, requireWorkspaceMembership: true, requireWorkspaceAdmin: true });
  if (!s) return NextResponse.json({ ok: false, error: "workspace_admin_required" }, { status: 403 });
  const parsed = body.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ ok: false, error: "invalid_channel_id" }, { status: 400 });
  const organizationId = String(s.organizationId), userId = String(s.userId), channelId = parsed.data.channelId;
  if (channelId) await prisma.chatApprovalChannel.upsert({ where: { organizationId_provider: { organizationId, provider: "slack" } }, create: { organizationId, provider: "slack", channelId, updatedByUserId: userId }, update: { channelId, updatedByUserId: userId } });
  else await prisma.chatApprovalChannel.deleteMany({ where: { organizationId, provider: "slack" } });
  try {
    await recordAudit({ organizationId: idFactory.organization(organizationId), actorUserId: idFactory.user(userId), actorKind: "user", action: "chat.approval_channel_set", outcome: "success", entityRef: "chat:slack", correlationId: idFactory.correlation(`chat_channel_${Date.now().toString(36)}`), source: "live", detail: { provider: "slack", channelId } });
  } catch { /* best-effort */ }
  return NextResponse.json({ ok: true, data: { channelId } }, { headers: { "Cache-Control": "private, no-store" } });
}
