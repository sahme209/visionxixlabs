import "server-only";

import { Resend } from "resend";
import { prisma } from "@/lib/db";
import {
  MAX_RECIPIENTS_PER_EVENT, emailDeliveryKey, renderApprovalRequestEmail, renderDeployOutcomeEmail, renderTicketApprovalEmail, renderTicketDecisionEmail, subscribersFor,
  type ReleaseEmailEvent, type RenderedEmail,
} from "@/lib/releaseops/releaseEmailNotifications";
import { resendSendOptions } from "@/lib/email/resendSend";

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
  const result = await new Resend(key).emails.send({ from: process.env.RESEND_FROM_EMAIL || "V19 <onboarding@resend.dev>", to, subject: email.subject, text: email.text, html: email.html }, resendSendOptions());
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
  /** Retry job only: mail just these people, and only where their delivery is queued or failed once. */
  retryUserIds?: readonly string[];
}): Promise<{ sent: number; failed: number; queued?: number }> {
  const send = input.send ?? resendSend;
  let sent = 0, failed = 0, queued = 0;
  try {
    const subscriptions = await prisma.releaseEmailSubscription.findMany({ where: { organizationId: input.organizationId }, take: 2000, select: { userId: true, environmentId: true, events: true } });
    const userIds = subscribersFor(subscriptions, input.event, input.environmentId);
    if (!userIds.length) return { sent, failed };
    const members = await prisma.orgMembership.findMany({ where: { organizationId: input.organizationId, userId: { in: userIds }, acceptedAt: { not: null } }, select: { userId: true, role: true } });
    const allowed = members.filter((m) => !input.eligible || input.eligible({ userId: m.userId, role: String(m.role) })).map((m) => m.userId);
    if (!allowed.length) return { sent, failed };
    const users = await prisma.user.findMany({ where: { id: { in: allowed }, emailVerifiedAt: { not: null } }, select: { id: true, email: true }, take: MAX_RECIPIENTS_PER_EVENT });
    const deliveryKey = emailDeliveryKey(input.event, input.subjectId);
    const retryOnly = input.retryUserIds ? new Set(input.retryUserIds) : null;
    const recipients = retryOnly ? users.filter((u) => retryOnly.has(u.id)) : users;
    const clock = input.clock ?? Date.now;
    const started = clock();
    const where = (userId: string) => ({ organizationId: input.organizationId, userId, deliveryKey });
    const deliverTo = async (user: { id: string; email: string }) => {
      // Claim the delivery first: a repeated announcement finds it and sends nothing. A retry
      // claims only a row still waiting (queued) or failed once, so each person gets one mail.
      let failedStatus: "failed" | "failed_final" = "failed";
      let claimedId: string | null = null;
      if (retryOnly) {
        const fromFailed = await prisma.releaseEmailDelivery.updateMany({ where: { ...where(user.id), status: "failed" }, data: { status: "sending" } }).catch(() => ({ count: 0 }));
        if (fromFailed.count === 1) failedStatus = "failed_final";
        else {
          const fromQueued = await prisma.releaseEmailDelivery.updateMany({ where: { ...where(user.id), status: "queued" }, data: { status: "sending" } }).catch(() => ({ count: 0 }));
          if (fromQueued.count !== 1) return;
        }
      } else {
        const claimed = await prisma.releaseEmailDelivery.create({ data: { ...where(user.id), event: input.event, status: "sending" }, select: { id: true } }).catch(() => null);
        if (!claimed) return;
        claimedId = claimed.id;
      }
      const ok = await withTimeout(send(user.email, input.email), RELEASE_EMAIL_SEND_TIMEOUT_MS).catch(() => false);
      if (ok) sent++; else failed++;
      const status = ok ? "sent" : failedStatus;
      await (claimedId
        ? prisma.releaseEmailDelivery.update({ where: { id: claimedId }, data: { status } })
        : prisma.releaseEmailDelivery.updateMany({ where: { ...where(user.id), status: "sending" }, data: { status } })
      ).catch(() => undefined);
    };
    // These run inside the request that asked for a deployment or approval, so a slow mail
    // provider must not hold it: a few at a time, each with a timeout, and no new batch once
    // the budget is spent. Nobody is dropped: people not reached yet are recorded as queued,
    // and the retry job mails them (and anyone whose send failed) a few minutes later.
    let i = 0;
    for (; i < recipients.length; i += RELEASE_EMAIL_CONCURRENCY) {
      if (i > 0 && clock() - started > RELEASE_EMAIL_BUDGET_MS) break;
      await Promise.allSettled(recipients.slice(i, i + RELEASE_EMAIL_CONCURRENCY).map(deliverTo));
    }
    const notReached = recipients.slice(i);
    if (notReached.length && !retryOnly) {
      await prisma.releaseEmailDelivery.createMany({ data: notReached.map((u) => ({ ...where(u.id), event: input.event, status: "queued" })), skipDuplicates: true }).catch(() => undefined);
      queued += notReached.length;
    }
  } catch { /* best-effort: the deployment record is the source of truth */ }
  return queued ? { sent, failed, queued } : { sent, failed };
}

async function environmentName(organizationId: string, environmentId: string): Promise<string> {
  const env = await prisma.environment.findFirst({ where: { id: environmentId, organizationId }, select: { name: true, slug: true } }).catch(() => null);
  return env?.name || env?.slug || "an environment";
}

/** Deploy outcome emails, called when a deployment's outcome is recorded. */
export async function emailDeploymentOutcome(execution: { id: string; organizationId: string; environmentId: string; repositoryFullName: string; sourceCommitSha: string | null; sourceRef: string | null; workflowUrl?: string | null }, conclusion: string | null, retryUserIds?: readonly string[]): Promise<void> {
  const event: ReleaseEmailEvent = conclusion === "success" ? "deploy_succeeded" : "deploy_failed";
  const email = renderDeployOutcomeEmail({
    repositoryFullName: execution.repositoryFullName, environmentName: await environmentName(execution.organizationId, execution.environmentId),
    commitSha: execution.sourceCommitSha, ref: execution.sourceRef, conclusion, workflowUrl: execution.workflowUrl, cockpitUrl: `${cockpitOrigin()}/control/services`,
  });
  await sendReleaseEmails({ organizationId: execution.organizationId, event, environmentId: execution.environmentId, subjectId: execution.id, email, retryUserIds });
}

/** Approval request emails go only to subscribers who can approve: the approver group's members, or owners and admins when it has none. */
export async function emailApprovalRequest(request: { id: string; organizationId: string; environmentId: string; repositoryFullName: string; commitSha: string; reason: string; requestedBy: string; approverGroupId: string | null }, retryUserIds?: readonly string[]): Promise<void> {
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
      organizationId: request.organizationId, event: "approval_requested", environmentId: request.environmentId, subjectId: request.id, email, retryUserIds,
      // The requester never approves their own deployment, so they aren't asked to.
      eligible: (m) => m.userId !== request.requestedBy && (group ? group.memberUserIds.includes(m.userId) : m.role === "owner" || m.role === "admin"),
    });
  } catch { /* best-effort */ }
}

/** The follow-up sent once when a ticket's window is about to open and it still waits: its own delivery key. */
export const TICKET_SOON_SUFFIX = ":soon";
/** A moved ticket asks again, once per new window: the delivery key carries the window's start minute. */
export const ticketMovedSuffix = (windowStart: Date) => `:m${Math.floor(windowStart.getTime() / 60_000)}`;

type TicketForEmail = { id: string; organizationId: string; number: number; title: string; environmentId: string; windowStart: Date; windowEnd: Date; risk: string; requiredApprovals: number; approvals: unknown; emergencyReason: string | null; requestedBy: string };
const TICKET_EMAIL_SELECT = { id: true, organizationId: true, number: true, title: true, environmentId: true, windowStart: true, windowEnd: true, risk: true, requiredApprovals: true, approvals: true, emergencyReason: true, requestedBy: true } as const;

/**
 * A V19 change ticket waiting for approval: mailed to people who subscribed to approval requests
 * for its environment and can approve it (the approver group, or owners and admins), never the
 * requester or someone who already approved. Once per person per ticket; `soon` is the single
 * follow-up when its window is about to open.
 */
export async function emailTicketApprovalRequest(ticket: TicketForEmail, opts: { soon?: boolean; moved?: boolean; retryUserIds?: readonly string[]; send?: Send } = {}): Promise<{ sent: number; failed: number; queued?: number }> {
  try {
    const [requester, env] = await Promise.all([
      prisma.user.findFirst({ where: { id: ticket.requestedBy }, select: { name: true, email: true } }).catch(() => null),
      prisma.environment.findFirst({ where: { id: ticket.environmentId, organizationId: ticket.organizationId }, select: { name: true, slug: true, approverGroupId: true } }),
    ]);
    if (!env) return { sent: 0, failed: 0 };
    const group = env.approverGroupId ? await prisma.approverGroup.findFirst({ where: { id: env.approverGroupId, organizationId: ticket.organizationId }, select: { memberUserIds: true } }) : null;
    // A group that can't be read means nobody can be shown to be an approver: send nothing.
    if (env.approverGroupId && !group) return { sent: 0, failed: 0 };
    const approved = new Set((Array.isArray(ticket.approvals) ? ticket.approvals : []).map((a) => String((a as { userId?: unknown } | null)?.userId ?? "")));
    const email = renderTicketApprovalEmail({
      key: `V19-${ticket.number}`, title: ticket.title, environmentName: env.name || env.slug, windowStart: ticket.windowStart, windowEnd: ticket.windowEnd, risk: ticket.risk,
      requiredApprovals: ticket.requiredApprovals, approvalsSoFar: approved.size, emergencyReason: ticket.emergencyReason,
      requesterName: requester?.name || requester?.email || "A workspace member", cockpitUrl: `${cockpitOrigin()}/control/tickets?ticket=V19-${ticket.number}`,
    }, opts.moved ? "moved" : !!opts.soon);
    return await sendReleaseEmails({
      organizationId: ticket.organizationId, event: "approval_requested", environmentId: ticket.environmentId, subjectId: `${ticket.id}${opts.moved ? ticketMovedSuffix(ticket.windowStart) : opts.soon ? TICKET_SOON_SUFFIX : ""}`, email, retryUserIds: opts.retryUserIds, send: opts.send,
      eligible: (m) => m.userId !== ticket.requestedBy && !approved.has(m.userId) && (group ? group.memberUserIds.includes(m.userId) : m.role === "owner" || m.role === "admin"),
    });
  } catch { return { sent: 0, failed: 0 }; /* best-effort */ }
}

/** Tells the requester their ticket was approved or rejected. Their own ticket, so no subscription is needed; verified address only. */
export async function emailTicketDecision(ticket: Pick<TicketForEmail, "organizationId" | "number" | "title" | "environmentId" | "windowStart" | "windowEnd" | "requestedBy">, decision: { approved: boolean; decidedBy: string; note: string | null }, send: Send = resendSend): Promise<boolean> {
  try {
    const [requester, decider, member] = await Promise.all([
      prisma.user.findFirst({ where: { id: ticket.requestedBy, emailVerifiedAt: { not: null } }, select: { email: true } }),
      prisma.user.findFirst({ where: { id: decision.decidedBy }, select: { name: true, email: true } }).catch(() => null),
      prisma.orgMembership.findFirst({ where: { organizationId: ticket.organizationId, userId: ticket.requestedBy, acceptedAt: { not: null } }, select: { userId: true } }),
    ]);
    // Someone who has left the workspace hears nothing more about it.
    if (!requester || !member) return false;
    const email = renderTicketDecisionEmail({
      key: `V19-${ticket.number}`, title: ticket.title, environmentName: await environmentName(ticket.organizationId, ticket.environmentId), windowStart: ticket.windowStart, windowEnd: ticket.windowEnd,
      cockpitUrl: `${cockpitOrigin()}/control/tickets?ticket=V19-${ticket.number}`, approved: decision.approved, deciderName: decider?.name || decider?.email?.split("@")[0] || "An approver", note: decision.note,
    });
    return await withTimeout(send(requester.email, email), RELEASE_EMAIL_SEND_TIMEOUT_MS).catch(() => false);
  } catch { return false; }
}

/** A queued or failed delivery is retried between these ages; older ones are left alone. */
export const RELEASE_EMAIL_RETRY_MIN_AGE_MS = 2 * 60_000;
export const RELEASE_EMAIL_RETRY_MAX_AGE_MS = 24 * 3_600_000;

/**
 * Retry job, run by the notification retry cron: mail everyone whose release email was queued
 * (not reached in time) or failed once. Each subject is re-read and goes through the same send
 * path, so recipients are checked again (still subscribed, member, verified, allowed to approve).
 * An approval request that is no longer pending, or a deployment without an outcome, is not
 * mailed: its rows are closed as "cancelled". A second failure ends as "failed_final".
 */
export async function retryReleaseEmails(now: Date = new Date(), limit = 200): Promise<{ subjects: number; cancelled: number }> {
  let subjects = 0, cancelled = 0;
  try {
    const rows = await prisma.releaseEmailDelivery.findMany({
      where: { status: { in: ["queued", "failed"] }, createdAt: { gt: new Date(now.getTime() - RELEASE_EMAIL_RETRY_MAX_AGE_MS), lt: new Date(now.getTime() - RELEASE_EMAIL_RETRY_MIN_AGE_MS) } },
      orderBy: { createdAt: "asc" }, take: limit, select: { organizationId: true, userId: true, deliveryKey: true },
    });
    const groups = new Map<string, { organizationId: string; deliveryKey: string; userIds: string[] }>();
    for (const row of rows) {
      const k = `${row.organizationId}\u0000${row.deliveryKey}`;
      const g = groups.get(k) ?? { organizationId: row.organizationId, deliveryKey: row.deliveryKey, userIds: [] };
      g.userIds.push(row.userId);
      groups.set(k, g);
    }
    for (const g of groups.values()) {
      const cut = g.deliveryKey.indexOf(":");
      const event = g.deliveryKey.slice(0, cut);
      const subjectId = g.deliveryKey.slice(cut + 1);
      let mailed = false;
      try {
        if (event === "approval_requested") {
          const request = await prisma.deployApprovalRequest.findFirst({ where: { id: subjectId, organizationId: g.organizationId, status: "pending", expiresAt: { gt: now } }, select: { id: true, organizationId: true, environmentId: true, repositoryFullName: true, commitSha: true, reason: true, requestedBy: true, approverGroupId: true } });
          if (request) { await emailApprovalRequest(request, g.userIds); mailed = true; }
          else {
            // The same event also carries V19 change tickets: mail only while one still waits and its window hasn't ended.
            const cut = subjectId.indexOf(":");
            const suffix = cut < 0 ? "" : subjectId.slice(cut);
            const soon = suffix === TICKET_SOON_SUFFIX;
            const ticket = await prisma.v19ChangeTicket.findFirst({ where: { id: cut < 0 ? subjectId : subjectId.slice(0, cut), organizationId: g.organizationId, state: "awaiting_approval", windowEnd: { gt: now } }, select: TICKET_EMAIL_SELECT });
            // A "moved" email is only still true while the ticket has the window it was written for.
            const moved = !!ticket && suffix !== "" && !soon && suffix === ticketMovedSuffix(ticket.windowStart);
            if (ticket && suffix !== "" && !soon && !moved) { /* moved again since: the newer email covers it */ } else
            if (ticket) { await emailTicketApprovalRequest(ticket, { soon, moved, retryUserIds: g.userIds }); mailed = true; }
          }
        } else if (event === "deploy_succeeded" || event === "deploy_failed") {
          const execution = await prisma.deploymentExecution.findFirst({ where: { id: subjectId, organizationId: g.organizationId }, select: { id: true, organizationId: true, environmentId: true, repositoryFullName: true, sourceCommitSha: true, sourceRef: true, workflowUrl: true, conclusion: true } });
          // Only mail the outcome the email was about: success for "succeeded", anything else for "failed".
          if (execution?.conclusion && (execution.conclusion === "success") === (event === "deploy_succeeded")) { await emailDeploymentOutcome(execution, execution.conclusion, g.userIds); mailed = true; }
        }
      } catch { continue; /* leave the rows for the next run */ }
      if (mailed) { subjects++; continue; }
      const closed = await prisma.releaseEmailDelivery.updateMany({ where: { organizationId: g.organizationId, deliveryKey: g.deliveryKey, userId: { in: g.userIds }, status: { in: ["queued", "failed"] } }, data: { status: "cancelled" } }).catch(() => ({ count: 0 }));
      cancelled += closed.count;
    }
  } catch { /* best-effort: the next run tries again */ }
  return { subjects, cancelled };
}
