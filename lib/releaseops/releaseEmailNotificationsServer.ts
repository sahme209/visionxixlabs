import "server-only";

import { Resend } from "resend";
import { prisma } from "@/lib/db";
import {
  MAX_RECIPIENTS_PER_EVENT, emailDeliveryKey, renderApprovalRequestEmail, renderDeployOutcomeEmail, subscribersFor,
  type ReleaseEmailEvent, type RenderedEmail,
} from "@/lib/releaseops/releaseEmailNotifications";

function cockpitOrigin(): string {
  try { if (process.env.NEXTAUTH_URL) return new URL(process.env.NEXTAUTH_URL).origin; } catch { /* default */ }
  return "https://visionxixlabs.com";
}

type Send = (to: string, email: RenderedEmail) => Promise<boolean>;

/** One mail provider call may take this long before it counts as failed. */
export const RELEASE_EMAIL_SEND_TIMEOUT_MS = 10_000;
/** How many people are mailed at once. */
export const RELEASE_EMAIL_CONCURRENCY = 5;
/** No new batch starts after this much time in one announcement. */
export const RELEASE_EMAIL_BUDGET_MS = 20_000;

function withTimeout(work: Promise<boolean>, ms: number): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<boolean>((resolve) => { timer = setTimeout(() => resolve(false), ms); });
  return Promise.race([work, timeout]).finally(() => clearTimeout(timer));
}

const resendSend: Send = async (to, email) => {
  const key = process.env.RESEND_API_KEY;
  if (!key?.startsWith("re_")) return false;
  const result = await new Resend(key).emails.send({ from: process.env.RESEND_FROM_EMAIL || "V19 <onboarding@resend.dev>", to, subject: email.subject, text: email.text, html: email.html });
  return !result.error;
};

/**
 * Email every verified, accepted workspace member subscribed to `event` here, once per person per
 * subject. `eligible` narrows recipients further (approval requests go only to people who can approve).
 * Best-effort: returns how many were sent and never throws.
 */
export async function sendReleaseEmails(input: {
  organizationId: string; event: ReleaseEmailEvent; environmentId: string; subjectId: string; email: RenderedEmail;
  eligible?: (member: { userId: string; role: string }) => boolean; send?: Send; clock?: () => number;
}): Promise<{ sent: number; failed: number }> {
  const send = input.send ?? resendSend;
  let sent = 0, failed = 0;
  try {
    const subscriptions = await prisma.releaseEmailSubscription.findMany({ where: { organizationId: input.organizationId }, take: 2000, select: { userId: true, environmentId: true, events: true } });
    const userIds = subscribersFor(subscriptions, input.event, input.environmentId);
    if (!userIds.length) return { sent, failed };
    const members = await prisma.orgMembership.findMany({ where: { organizationId: input.organizationId, userId: { in: userIds }, acceptedAt: { not: null } }, select: { userId: true, role: true } });
    const allowed = members.filter((m) => !input.eligible || input.eligible({ userId: m.userId, role: String(m.role) })).map((m) => m.userId);
    if (!allowed.length) return { sent, failed };
    const users = await prisma.user.findMany({ where: { id: { in: allowed }, emailVerifiedAt: { not: null } }, select: { id: true, email: true }, take: MAX_RECIPIENTS_PER_EVENT });
    const deliveryKey = emailDeliveryKey(input.event, input.subjectId);
    const clock = input.clock ?? Date.now;
    const started = clock();
    const deliverTo = async (user: { id: string; email: string }) => {
      // Claim the delivery first: a repeated announcement finds it and sends nothing.
      const claimed = await prisma.releaseEmailDelivery.create({ data: { organizationId: input.organizationId, userId: user.id, deliveryKey, event: input.event, status: "sending" }, select: { id: true } }).catch(() => null);
      if (!claimed) return;
      const ok = await withTimeout(send(user.email, input.email), RELEASE_EMAIL_SEND_TIMEOUT_MS).catch(() => false);
      if (ok) sent++; else failed++;
      await prisma.releaseEmailDelivery.update({ where: { id: claimed.id }, data: { status: ok ? "sent" : "failed" } }).catch(() => undefined);
    };
    // These run inside the request that asked for a deployment or approval, so a slow mail
    // provider must not hold it: a few at a time, each with a timeout, and no new batch once
    // the budget is spent (people not reached yet are never claimed, so nothing is half-sent).
    for (let i = 0; i < users.length; i += RELEASE_EMAIL_CONCURRENCY) {
      if (i > 0 && clock() - started > RELEASE_EMAIL_BUDGET_MS) break;
      await Promise.allSettled(users.slice(i, i + RELEASE_EMAIL_CONCURRENCY).map(deliverTo));
    }
  } catch { /* best-effort: the deployment record is the source of truth */ }
  return { sent, failed };
}

async function environmentName(organizationId: string, environmentId: string): Promise<string> {
  const env = await prisma.environment.findFirst({ where: { id: environmentId, organizationId }, select: { name: true, slug: true } }).catch(() => null);
  return env?.name || env?.slug || "an environment";
}

/** Deploy outcome emails, called when a deployment's outcome is recorded. */
export async function emailDeploymentOutcome(execution: { id: string; organizationId: string; environmentId: string; repositoryFullName: string; sourceCommitSha: string | null; sourceRef: string | null; workflowUrl?: string | null }, conclusion: string | null): Promise<void> {
  const event: ReleaseEmailEvent = conclusion === "success" ? "deploy_succeeded" : "deploy_failed";
  const email = renderDeployOutcomeEmail({
    repositoryFullName: execution.repositoryFullName, environmentName: await environmentName(execution.organizationId, execution.environmentId),
    commitSha: execution.sourceCommitSha, ref: execution.sourceRef, conclusion, workflowUrl: execution.workflowUrl, cockpitUrl: `${cockpitOrigin()}/control/services`,
  });
  await sendReleaseEmails({ organizationId: execution.organizationId, event, environmentId: execution.environmentId, subjectId: execution.id, email });
}

/** Approval request emails go only to subscribers who can approve: the approver group's members, or owners and admins when it has none. */
export async function emailApprovalRequest(request: { id: string; organizationId: string; environmentId: string; repositoryFullName: string; commitSha: string; reason: string; requestedBy: string; approverGroupId: string | null }): Promise<void> {
  try {
    const [requester, group] = await Promise.all([
      prisma.user.findFirst({ where: { id: request.requestedBy }, select: { name: true, email: true } }).catch(() => null),
      request.approverGroupId ? prisma.approverGroup.findFirst({ where: { id: request.approverGroupId, organizationId: request.organizationId }, select: { memberUserIds: true } }) : Promise.resolve(null),
    ]);
    // A group that can't be read means nobody can be shown to be an approver: send nothing.
    if (request.approverGroupId && !group) return;
    const email = renderApprovalRequestEmail({
      repositoryFullName: request.repositoryFullName, environmentName: await environmentName(request.organizationId, request.environmentId),
      commitSha: request.commitSha, reason: request.reason, requesterName: requester?.name || requester?.email || "A workspace member", cockpitUrl: `${cockpitOrigin()}/control/governance`,
    });
    await sendReleaseEmails({
      organizationId: request.organizationId, event: "approval_requested", environmentId: request.environmentId, subjectId: request.id, email,
      // The requester never approves their own deployment, so they aren't asked to.
      eligible: (m) => m.userId !== request.requestedBy && (group ? group.memberUserIds.includes(m.userId) : m.role === "owner" || m.role === "admin"),
    });
  } catch { /* best-effort */ }
}
