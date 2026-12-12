/**
 * Email for connector events: owners and admins when a connection breaks or recovers, and the person who
 * asked for a connector when an admin connects it or declines the request. Best-effort and bounded: a mail
 * service that never answers must not hold a request or a cron run.
 */
import "server-only";
import { Resend } from "resend";
import { prisma } from "@/lib/db";
import { resendSendOptions } from "@/lib/email/resendSend";

const EMAIL_TIMEOUT_MS = 10_000;
const FOOTER = "\n\nSent by V19. Connector sign-ins and tool output are never included in email.";

async function send(to: string[], subject: string, text: string): Promise<void> {
  const key = process.env.RESEND_API_KEY;
  if (!key || !to.length) return;
  const sending = new Resend(key).emails.send({ from: process.env.RESEND_FROM_EMAIL || "V19 <onboarding@resend.dev>", to, subject: `V19 Connectors: ${subject}`, text: `${text}${FOOTER}` }, resendSendOptions());
  let timer: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([sending, new Promise((resolve) => { timer = setTimeout(resolve, EMAIL_TIMEOUT_MS); })]).finally(() => clearTimeout(timer));
}

async function emailsOf(userIds: string[]): Promise<string[]> {
  if (!userIds.length) return [];
  const users = await prisma.user.findMany({ where: { id: { in: userIds } }, select: { email: true }, take: 20 });
  return users.map((u) => u.email).filter((e): e is string => Boolean(e));
}

/** The workspace's owners and admins. */
export async function emailConnectorAdmins(organizationId: string, subject: string, text: string): Promise<void> {
  try {
    const members = await prisma.orgMembership.findMany({ where: { organizationId, acceptedAt: { not: null }, role: { in: ["owner", "admin"] } }, select: { userId: true }, take: 20 });
    await send(await emailsOf(members.map((m) => m.userId)), subject, text);
  } catch { /* best-effort */ }
}

/** One member of the workspace, only while they still belong to it. */
export async function emailConnectorMember(organizationId: string, userId: string, subject: string, text: string): Promise<void> {
  try {
    const member = await prisma.orgMembership.findFirst({ where: { organizationId, userId, acceptedAt: { not: null } }, select: { userId: true } });
    if (!member) return;
    await send(await emailsOf([userId]), subject, text);
  } catch { /* best-effort */ }
}

/** Where people manage connectors in the cockpit. */
export function connectorsPageUrl(): string {
  const configured = process.env.NEXTAUTH_URL?.trim();
  let origin = "https://visionxixlabs.com";
  try { if (configured) origin = new URL(configured).origin; } catch { /* keep default */ }
  return `${origin}/control/plugins?tab=connectors`;
}
