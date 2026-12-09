import "server-only";

/** Security alerts wired to the database, webhooks and Resend email. */
import { prisma } from "@/lib/db";
import { Resend } from "resend";
import { dispatchWebhookEvent } from "@/lib/webhooks/dispatchWebhookEvent";
import { readWorkspaceNames, workspaceDisplayLabel } from "@/lib/workspace/workspaceNames";
import { createSecurityAlertService, type SentDigest } from "./securityAlertService";
import { securityAlertDigest } from "./securityAlerts";
import { resendSendOptions } from "@/lib/email/resendSend";

function cockpitOrigin(): string {
  try { if (process.env.NEXTAUTH_URL) return new URL(process.env.NEXTAUTH_URL).origin; } catch { /* default */ }
  return "https://visionxixlabs.com";
}

/** Who did it, by email where V19 knows the person. */
export async function alertActors(ids: Array<string | null>): Promise<Map<string, string>> {
  const wanted = [...new Set(ids.filter((x): x is string => Boolean(x) && !String(x).startsWith("api_key:")))];
  if (!wanted.length) return new Map();
  try {
    const users = await prisma.user.findMany({ where: { id: { in: wanted } }, select: { id: true, email: true }, take: 200 });
    return new Map(users.flatMap((u) => (u.email ? [[u.id, u.email] as [string, string]] : [])));
  } catch { return new Map(); }
}

export function alertActorLabel(id: string | null, emails: Map<string, string>): string {
  if (!id) return "V19 or an API key";
  if (id.startsWith("api_key:")) return `API key ${id.slice(8, 20)}`;
  return emails.get(id) ?? "a workspace member";
}

/** One digest to each verified owner and admin. Best-effort. */
async function notify(d: SentDigest): Promise<void> {
  const key = process.env.RESEND_API_KEY;
  if (!key?.startsWith("re_")) return;
  const admins = await prisma.orgMembership.findMany({ where: { organizationId: d.organizationId, role: { in: ["owner", "admin"] }, acceptedAt: { not: null } }, select: { userId: true }, take: 50 });
  if (!admins.length) return;
  const users = await prisma.user.findMany({ where: { id: { in: admins.map((a) => a.userId) }, emailVerifiedAt: { not: null } }, select: { email: true }, take: 50 });
  const [names, emails] = await Promise.all([readWorkspaceNames([d.organizationId]), alertActors(d.alerts.map((a) => a.actorUserId))]);
  const { subject, text } = securityAlertDigest({
    workspaceName: workspaceDisplayLabel(d.organizationId, names),
    link: `${cockpitOrigin()}/control/settings?section=security#security-alerts`,
    alerts: d.alerts.map((a) => ({ severity: a.severity, title: a.title, summary: a.summary, occurredAt: new Date(a.occurredAt), who: alertActorLabel(a.actorUserId, emails) })),
  });
  const resend = new Resend(key);
  for (const u of users) {
    if (!u.email) continue;
    try { await resend.emails.send({ from: process.env.RESEND_FROM_EMAIL || "V19 <onboarding@resend.dev>", to: u.email, subject, text }, resendSendOptions()); } catch { /* best-effort */ }
  }
}

export const securityAlerts = createSecurityAlertService(prisma, {
  notify,
  dispatch: (input) => dispatchWebhookEvent({ ...input, fireImmediately: true }),
});
