import { NextResponse, after, type NextRequest } from "next/server";
import { prisma } from "@/lib/db";
import { SITE_URL } from "@/lib/seo";
import { record as recordAudit } from "@/lib/audit/secureAudit";
import { id as idFactory } from "@/lib/domain/ids";
import { chatApprovalDeps } from "@/lib/chat/chatApprovalDeps";
import { verifyBotFrameworkRequest } from "@/lib/chat/teams/botAuth";
import { sendTeamsActivity } from "@/lib/chat/teams/botConnector";
import { handleTeamsInvoke, handleTeamsMessage, type TeamsActivity, type TeamsIo } from "@/lib/chat/teams/teamsHttp";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

const io: TeamsIo = {
  async reply(a, text) {
    if (a.serviceUrl && a.conversation?.id) await sendTeamsActivity(a.serviceUrl, a.conversation.id, { type: "message", text, ...(a.id ? { replyToId: a.id } : {}) });
  },
  async saveChannel(organizationId, userId, conversationId, serviceUrl) {
    await prisma.chatApprovalChannel.upsert({ where: { organizationId_provider: { organizationId, provider: "teams" } }, create: { organizationId, provider: "teams", channelId: conversationId, serviceUrl, updatedByUserId: userId }, update: { channelId: conversationId, serviceUrl, updatedByUserId: userId } });
    try {
      await recordAudit({ organizationId: idFactory.organization(organizationId), actorUserId: idFactory.user(userId), actorKind: "user", action: "chat.approval_channel_set", outcome: "success", entityRef: "chat:teams", correlationId: idFactory.correlation(`chat_channel_${Date.now().toString(36)}`), source: "live", detail: { provider: "teams" } });
    } catch { /* best-effort */ }
  },
  async snapshotCard(approvalRequestId) {
    const s = await prisma.engineerApprovalSnapshot.findUnique({ where: { approvalRequestId }, select: { action: true, riskLevel: true, requiredApprovers: true } });
    return s ? { title: s.action, action: s.action, riskLevel: s.riskLevel, requiredApprovers: s.requiredApprovers } : null;
  },
  openUrl: (id) => `${SITE_URL}/dashboard/workforce/approvals/${encodeURIComponent(id)}`,
};

/** Microsoft Bot Framework endpoint for the V19 Teams bot. Every request must carry a valid Bot Framework token. */
export async function POST(request: NextRequest) {
  const raw = await request.text();
  if (raw.length > 256 * 1024) return NextResponse.json({ ok: false }, { status: 413 });
  let activity: TeamsActivity;
  try { activity = JSON.parse(raw) as TeamsActivity; } catch { return NextResponse.json({ ok: false }, { status: 400 }); }
  const auth = await verifyBotFrameworkRequest({ appId: process.env.TEAMS_BOT_APP_ID, authorization: request.headers.get("authorization"), activityServiceUrl: activity.serviceUrl });
  if (!auth.ok) return NextResponse.json({ ok: false, error: auth.reason === "not_configured" ? "teams_approvals_not_configured" : "invalid_bot_token" }, { status: auth.reason === "not_configured" ? 503 : 401 });
  if (activity.type === "invoke") return NextResponse.json(await handleTeamsInvoke(activity, chatApprovalDeps, io));
  if (activity.type === "message") after(() => handleTeamsMessage(activity, chatApprovalDeps, io));
  return new NextResponse(null, { status: 200 });
}
