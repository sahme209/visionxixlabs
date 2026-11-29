/**
 * Posts a new approval request to the workspace's chosen Slack channel with Approve / Reject buttons.
 * Runs only when an owner or admin has chosen a channel and Slack is connected with chat:write.
 * Best-effort: a chat outage never blocks or changes the approval itself.
 */
import "server-only";
import { prisma } from "@/lib/db";
import { SITE_URL } from "@/lib/seo";
import { connectionCredentialContext } from "@/lib/integrations/tenantAuthorization";
import { decryptScopedCredential } from "@/lib/security/credentialVault";
import { sendSlackMessage } from "@/lib/integrations/slack/slackAdapter";
import { approvalRequestBlocks } from "./slackApprovalBlocks";

export async function announceApprovalInChat(input: { organizationId: string; approvalRequestId: string; title: string }): Promise<void> {
  try {
    if (!process.env.SLACK_SIGNING_SECRET) return; // buttons would not work without verified callbacks
    const channel = await prisma.chatApprovalChannel.findUnique({ where: { organizationId_provider: { organizationId: input.organizationId, provider: "slack" } }, select: { channelId: true } });
    if (!channel) return;
    const conn = await prisma.tenantIntegrationConnection.findUnique({ where: { organizationId_provider: { organizationId: input.organizationId, provider: "slack" } }, select: { id: true, status: true, revokedAt: true, encryptedCredential: true, scopesJson: true } });
    if (!conn || conn.status !== "active" || conn.revokedAt || !Array.isArray(conn.scopesJson) || !conn.scopesJson.includes("chat:write")) return;
    const snap = await prisma.engineerApprovalSnapshot.findUnique({ where: { approvalRequestId: input.approvalRequestId }, select: { organizationId: true, action: true, riskLevel: true, requiredApprovers: true, status: true } });
    if (!snap || snap.organizationId !== input.organizationId || snap.status !== "pending") return;
    const token = decryptScopedCredential(conn.encryptedCredential, connectionCredentialContext({ organizationId: input.organizationId, provider: "slack", connectionId: conn.id }));
    const msg = approvalRequestBlocks({ approvalRequestId: input.approvalRequestId, title: input.title.slice(0, 150), action: snap.action, riskLevel: snap.riskLevel, requiredApprovers: snap.requiredApprovers, openUrl: `${SITE_URL}/dashboard/workforce/approvals/${encodeURIComponent(input.approvalRequestId)}` });
    await sendSlackMessage({ mode: "bot_token", destination: channel.channelId, botToken: token, text: msg.text, blocks: msg.blocks });
  } catch { /* best-effort */ }
}
