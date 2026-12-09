import "server-only";

/** API key expiry notices wired to the database, Resend email and webhooks. */
import { prisma } from "@/lib/db";
import { Resend } from "resend";
import { dispatchWebhookEvent } from "@/lib/webhooks/dispatchWebhookEvent";
import { readWorkspaceNames, workspaceDisplayLabel } from "@/lib/workspace/workspaceNames";
import { createApiKeyExpiryNotices, type ExpiryNoticeDb } from "./apiKeyExpiryNotices";
import { expiryNoticeEmail, type ExpiringKeyLine } from "./apiKeyRotation";
import { resendSendOptions } from "@/lib/email/resendSend";

function cockpitOrigin(): string {
  try { if (process.env.NEXTAUTH_URL) return new URL(process.env.NEXTAUTH_URL).origin; } catch { /* default */ }
  return "https://visionxixlabs.com";
}

/** One email to each verified owner and admin. Best-effort. */
async function notify(organizationId: string, keys: ExpiringKeyLine[], now: Date): Promise<void> {
  const key = process.env.RESEND_API_KEY;
  if (!key?.startsWith("re_")) return;
  const admins = await prisma.orgMembership.findMany({ where: { organizationId, role: { in: ["owner", "admin"] }, acceptedAt: { not: null } }, select: { userId: true }, take: 50 });
  if (!admins.length) return;
  const users = await prisma.user.findMany({ where: { id: { in: admins.map((a) => a.userId) }, emailVerifiedAt: { not: null } }, select: { email: true }, take: 50 });
  const names = await readWorkspaceNames([organizationId]);
  const { subject, text } = expiryNoticeEmail({ workspaceName: workspaceDisplayLabel(organizationId, names), keys, link: `${cockpitOrigin()}/control/api-keys`, now });
  const resend = new Resend(key);
  for (const u of users) {
    if (!u.email) continue;
    try { await resend.emails.send({ from: process.env.RESEND_FROM_EMAIL || "V19 <onboarding@resend.dev>", to: u.email, subject, text }, resendSendOptions()); } catch { /* best-effort */ }
  }
}

export const apiKeyExpiryNotices = createApiKeyExpiryNotices(prisma as unknown as ExpiryNoticeDb, {
  notify,
  dispatch: (input) => dispatchWebhookEvent({ ...input, fireImmediately: true }),
});
