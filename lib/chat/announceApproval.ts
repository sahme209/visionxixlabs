/**
 * Posts a new approval request to the workspace's chosen Slack channel and Teams channel with Approve / Reject buttons.
 * Slack runs only when an owner or admin has chosen a channel and Slack is connected with chat:write; Teams only when
 * an owner or admin sent "post approvals here" in a channel and the V19 bot is configured.
 * Best-effort: a chat outage never blocks or changes the approval itself.
 */
import "server-only";
import { prisma } from "@/lib/db";
import { SITE_URL } from "@/lib/seo";
import { connectionCredentialContext } from "@/lib/integrations/tenantAuthorization";
import { decryptSecretValue } from "@/lib/security/customerKeyServer";
import { sendSlackMessage } from "@/lib/integrations/slack/slackAdapter";
import { approvalRequestBlocks } from "./slackApprovalBlocks";
import { teamsApprovalCard } from "./teams/teamsCards";
import { sendTeamsActivity } from "./teams/botConnector";

export async function announceApprovalInChat(input: { organizationId: string; approvalRequestId: string; title: string }): Promise<void> {
  await Promise.all([announceInSlack(input), announceInTeams(input)]);
}

const openUrl = (approvalRequestId: string) => `${SITE_URL}/dashboard/workforce/approvals/${encodeURIComponent(approvalRequestId)}`;

async function announceInTeams(input: { organizationId: string; approvalRequestId: string; title: string }): Promise<void> {
  try {
    if (!process.env.TEAMS_BOT_APP_ID || !process.env.TEAMS_BOT_APP_PASSWORD) return;
    const channel = await prisma.chatApprovalChannel.findUnique({ where: { organizationId_provider: { organizationId: input.organizationId, provider: "teams" } }, select: { channelId: true, serviceUrl: true } });
    if (!channel?.serviceUrl) return;
    const snap = await prisma.engineerApprovalSnapshot.findUnique({ where: { approvalRequestId: input.approvalRequestId }, select: { organizationId: true, action: true, riskLevel: true, requiredApprovers: true, status: true } });
    if (!snap || snap.organizationId !== input.organizationId || snap.status !== "pending") return;
    const card = teamsApprovalCard({ approvalRequestId: input.approvalRequestId, title: input.title.slice(0, 150), action: snap.action, riskLevel: snap.riskLevel, requiredApprovers: snap.requiredApprovers, openUrl: openUrl(input.approvalRequestId) });
    await sendTeamsActivity(channel.serviceUrl, channel.channelId, { type: "message", summary: `Approval needed: ${input.title.slice(0, 150)}`, attachments: [{ contentType: "application/vnd.microsoft.card.adaptive", content: card }] });
  } catch { /* best-effort */ }
}

async function announceInSlack(input: { organizationId: string; approvalRequestId: string; title: string }): Promise<void> {
  try {
    if (!process.env.SLACK_SIGNING_SECRET) return; // buttons would not work without verified callbacks
    const channel = await prisma.chatApprovalChannel.findUnique({ where: { organizationId_provider: { organizationId: input.organizationId, provider: "slack" } }, select: { channelId: true } });
    if (!channel) return;
    const conn = await prisma.tenantIntegrationConnection.findUnique({ where: { organizationId_provider: { organizationId: input.organizationId, provider: "slack" } }, select: { id: true, status: true, revokedAt: true, encryptedCredential: true, scopesJson: true } });
    if (!conn || conn.status !== "active" || conn.revokedAt || !Array.isArray(conn.scopesJson) || !conn.scopesJson.includes("chat:write")) return;
    const snap = await prisma.engineerApprovalSnapshot.findUnique({ where: { approvalRequestId: input.approvalRequestId }, select: { organizationId: true, action: true, riskLevel: true, requiredApprovers: true, status: true } });
    if (!snap || snap.organizationId !== input.organizationId || snap.status !== "pending") return;
    const token = await decryptSecretValue(input.organizationId, conn.encryptedCredential, connectionCredentialContext({ organizationId: input.organizationId, provider: "slack", connectionId: conn.id }));
    const msg = approvalRequestBlocks({ approvalRequestId: input.approvalRequestId, title: input.title.slice(0, 150), action: snap.action, riskLevel: snap.riskLevel, requiredApprovers: snap.requiredApprovers, openUrl: openUrl(input.approvalRequestId) });
    await sendSlackMessage({ mode: "bot_token", destination: channel.channelId, botToken: token, text: msg.text, blocks: msg.blocks });
  } catch { /* best-effort */ }
}
