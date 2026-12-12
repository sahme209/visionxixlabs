/**
 * V19 On-call IO boundary: opens pages for new deployment incidents, emails the person on call,
 * escalates when nobody acknowledges, and closes pages when the incident is closed in Tickets.
 * Run every minute by /api/cron/on-call. `V19_ON_CALL=off` stops paging (setup still works).
 */
import "server-only";

import { Resend } from "resend";
import { prisma } from "@/lib/db";
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";
import {
  CLOSED_INCIDENT_STATUSES, PAGE_LOOKBACK_MS, escalationAt, issueAckToken, onCallTokenSecret, parseSteps, policyFor,
  escalateNowPlan, renderCoverEmail, renderPageEmail, resolveStep, verifyAckToken, type IncidentCause, type PageEventKind, type PolicyStep,
} from "./onCallKernel";
import { resendSendOptions } from "@/lib/email/resendSend";

export function onCallPagingEnabled(env: Record<string, string | undefined> = process.env): boolean {
  return (env.V19_ON_CALL ?? "on").trim().toLowerCase() !== "off";
}

export function appOrigin(): string {
  try { if (process.env.NEXTAUTH_URL) return new URL(process.env.NEXTAUTH_URL).origin; } catch { /* default */ }
  return "https://visionxixlabs.com";
}

type SendEmail = (to: string, email: { subject: string; text: string; html: string }) => Promise<boolean>;

const resendSend: SendEmail = async (to, email) => {
  const key = process.env.RESEND_API_KEY;
  if (!key?.startsWith("re_")) return false;
  const result = await new Resend(key).emails.send({ from: process.env.RESEND_FROM_EMAIL || "V19 <onboarding@resend.dev>", to, subject: email.subject, text: email.text, html: email.html }, resendSendOptions());
  return !result.error;
};

async function event(organizationId: string, pageId: string, kind: PageEventKind, userIds: string[] = [], channel: string | null = null, detail: string | null = null) {
  await prisma.onCallPageEvent.create({ data: { organizationId, pageId, kind, userIds, channel, detail: detail?.slice(0, 300) ?? null } }).catch(() => undefined);
}

const audit = (organizationId: string, kind: string, subjectId: string, summary: string, actorUserId: string | null = null) =>
  appendAuditEvent(prisma as unknown as AuditEventRepo, { organizationId, kind, subjectKind: "on_call_page", subjectId, summary, actorUserId }).catch(() => undefined);

/** The change an incident is linked to: the release it names, or the deployment run that opened it. */
export async function describeIncidentCause(organizationId: string, releaseId: string): Promise<IncidentCause | null> {
  const environmentName = async (id: string | null | undefined) => (id ? (await prisma.environment.findFirst({ where: { id, organizationId }, select: { name: true } }).catch(() => null))?.name ?? null : null);
  const release = await prisma.release.findFirst({ where: { id: releaseId, organizationId }, select: { releaseTag: true, commitSha: true, targetEnvironmentId: true } }).catch(() => null);
  if (release) {
    const environment = await environmentName(release.targetEnvironmentId);
    const name = release.releaseTag ? `Release ${release.releaseTag}` : "A release";
    return { label: `${name}${release.commitSha ? ` (${release.commitSha.slice(0, 12)})` : ""}${environment ? ` to ${environment}` : ""}`, commitSha: release.commitSha, environment };
  }
  const run = await prisma.deploymentExecution.findFirst({ where: { id: releaseId, organizationId }, select: { repositoryFullName: true, sourceRef: true, sourceCommitSha: true, environmentId: true, pullRequestUrl: true, workflowUrl: true, triggeredByUserId: true } }).catch(() => null);
  if (!run) return null;
  const [environment, who] = await Promise.all([
    environmentName(run.environmentId),
    prisma.user.findFirst({ where: { id: run.triggeredByUserId }, select: { name: true, email: true } }).catch(() => null),
  ]);
  const by = who?.name || who?.email || null;
  return {
    label: `Deploy of ${run.repositoryFullName}${run.sourceRef ? `@${run.sourceRef}` : ""}${run.sourceCommitSha ? ` (${run.sourceCommitSha.slice(0, 12)})` : ""}${environment ? ` to ${environment}` : ""}${by ? ` by ${by}` : ""}`,
    repository: run.repositoryFullName, commitSha: run.sourceCommitSha, environment,
    pullRequestUrl: run.pullRequestUrl && /^https:\/\//.test(run.pullRequestUrl) ? run.pullRequestUrl : null,
    workflowUrl: run.workflowUrl && /^https:\/\//.test(run.workflowUrl) ? run.workflowUrl : null,
  };
}

async function memberIdsOf(organizationId: string): Promise<Set<string>> {
  const rows = await prisma.orgMembership.findMany({ where: { organizationId, acceptedAt: { not: null } }, select: { userId: true }, take: 2000 });
  return new Set(rows.map((r) => r.userId));
}

async function ownersAndAdmins(organizationId: string): Promise<string[]> {
  const rows = await prisma.orgMembership.findMany({ where: { organizationId, acceptedAt: { not: null }, role: { in: ["owner", "admin"] } }, select: { userId: true }, take: 20 });
  return rows.map((r) => r.userId);
}

/** Email each person once for this step of this page. Returns who was emailed. */
async function notify(input: {
  organizationId: string; pageId: string; userIds: string[]; incident: { title: string; severity: string; summary: string | null; releaseId: string };
  escalated: boolean; send: SendEmail; lead?: string;
}): Promise<string[]> {
  if (!input.userIds.length) return [];
  const users = await prisma.user.findMany({ where: { id: { in: input.userIds }, emailVerifiedAt: { not: null } }, select: { id: true, email: true } });
  const cause = await describeIncidentCause(input.organizationId, input.incident.releaseId);
  const secret = onCallTokenSecret();
  const origin = appOrigin();
  const emailed: string[] = [];
  for (const user of users) {
    const ackUrl = secret ? `${origin}/on-call/ack?t=${encodeURIComponent(issueAckToken(secret, input.pageId, user.id))}` : null;
    const email = renderPageEmail({ ...input.incident, cause, ackUrl, openUrl: `${origin}/control/on-call?page=${input.pageId}`, escalated: input.escalated, lead: input.lead });
    if (await input.send(user.email, email).catch(() => false)) emailed.push(user.id);
  }
  await event(input.organizationId, input.pageId, "notified", input.userIds, emailed.length ? "email" : null,
    emailed.length === input.userIds.length ? "Emailed and shown in the V19 desktop app" : `Shown in the V19 desktop app; email sent to ${emailed.length} of ${input.userIds.length}`);
  return emailed;
}

/** Email the person whose shift someone else just covered. Best effort: never blocks the cover itself. */
export async function sendCoverNotice(input: { toUserId: string; coverName: string; scheduleName: string; from: string; until: string }, send: SendEmail = resendSend): Promise<boolean> {
  try {
    const user = await prisma.user.findFirst({ where: { id: input.toUserId, emailVerifiedAt: { not: null } }, select: { email: true } });
    if (!user) return false;
    return await send(user.email, renderCoverEmail(input));
  } catch {
    return false;
  }
}

type Policy = { id: string; severities: string[]; stepsJson: unknown; repeatTimes: number; createdAt: Date };

async function onCallContext(organizationId: string) {
  const now = new Date();
  const [schedules, overrides, memberIds] = await Promise.all([
    prisma.onCallSchedule.findMany({ where: { organizationId }, select: { id: true, rotationStartAt: true, shiftHours: true, participantUserIds: true } }),
    prisma.onCallOverride.findMany({ where: { organizationId, endsAt: { gt: now } }, select: { id: true, scheduleId: true, userId: true, startsAt: true, endsAt: true, createdAt: true } }),
    memberIdsOf(organizationId),
  ]);
  return { schedules, overrides, memberIds };
}

/** Page the step due now. Falls back to owners and admins when nobody is on call, so a page is never unseen. */
async function pageStep(input: { organizationId: string; pageId: string; steps: PolicyStep[]; index: number; incident: { title: string; severity: string; summary: string | null; releaseId: string }; escalated: boolean; send: SendEmail; now: Date }) {
  const ctx = await onCallContext(input.organizationId);
  const step = input.steps[input.index % input.steps.length];
  let userIds = resolveStep(step, ctx.schedules, ctx.overrides, ctx.memberIds, input.now);
  if (!userIds.length) {
    userIds = await ownersAndAdmins(input.organizationId);
    await event(input.organizationId, input.pageId, "nobody_on_call", userIds, null, "Nobody was on call for this step, so owners and admins were paged");
  }
  const emailed = await notify({ organizationId: input.organizationId, pageId: input.pageId, userIds, incident: input.incident, escalated: input.escalated, send: input.send });
  return { userIds, emailed };
}

export interface OnCallTickResult { opened: number; escalated: number; resolved: number; failed?: number; skipped?: "disabled" | "migration_pending" }

/** One pass: open pages for new incidents, escalate overdue ones, close finished ones. */
export async function tickOnCall(now = new Date(), send: SendEmail = resendSend): Promise<OnCallTickResult> {
  const result: OnCallTickResult = { opened: 0, escalated: 0, resolved: 0 };
  if (!onCallPagingEnabled()) return { ...result, skipped: "disabled" };
  let policies: Array<Policy & { organizationId: string }>;
  try {
    policies = await prisma.onCallEscalationPolicy.findMany({ select: { id: true, organizationId: true, severities: true, stepsJson: true, repeatTimes: true, createdAt: true }, take: 2000 });
  } catch {
    return { ...result, skipped: "migration_pending" };
  }

  // 1. Close pages whose incident is no longer open.
  const live = await prisma.onCallPage.findMany({ where: { status: { in: ["triggered", "acknowledged"] } }, select: { id: true, organizationId: true, incidentId: true }, take: 500 });
  if (live.length) {
    const incidents = await prisma.deploymentIncident.findMany({ where: { id: { in: live.map((p) => p.incidentId) } }, select: { id: true, status: true } });
    const statusOf = new Map(incidents.map((i) => [i.id, i.status]));
    for (const page of live) {
      const status = statusOf.get(page.incidentId);
      if (status !== undefined && !CLOSED_INCIDENT_STATUSES.has(status)) continue;
      const closed = await prisma.onCallPage.updateMany({ where: { id: page.id, status: { in: ["triggered", "acknowledged"] } }, data: { status: "resolved", resolvedAt: now, nextEscalationAt: null } });
      if (closed.count !== 1) continue;
      await event(page.organizationId, page.id, "resolved", [], null, status ? `The incident was marked ${status.replace("_", " ")}` : "The incident was removed");
      result.resolved++;
    }
  }

  // 2. Open pages for open incidents that match a policy.
  const byOrg = new Map<string, Policy[]>();
  for (const p of policies) byOrg.set(p.organizationId, [...(byOrg.get(p.organizationId) ?? []), p]);
  for (const [organizationId, orgPolicies] of byOrg) {
    const since = new Date(Math.max(now.getTime() - PAGE_LOOKBACK_MS, Math.min(...orgPolicies.map((p) => p.createdAt.getTime()))));
    const open = await prisma.deploymentIncident.findMany({ where: { organizationId, status: "open", reportedAt: { gte: since } }, orderBy: { reportedAt: "asc" }, take: 50, select: { id: true, title: true, severity: true, summary: true, releaseId: true, reportedAt: true } });
    if (!open.length) continue;
    const paged = new Set((await prisma.onCallPage.findMany({ where: { incidentId: { in: open.map((i) => i.id) } }, select: { incidentId: true } })).map((p) => p.incidentId));
    for (const incident of open) {
      if (paged.has(incident.id)) continue;
      const policy = policyFor(orgPolicies, incident.severity);
      if (!policy) continue;
      const steps = parseSteps(policy.stepsJson);
      if (!steps.ok) continue;
      const plan = escalationAt(steps.value, policy.repeatTimes, now, now);
      if (!plan) continue;
      const page = await prisma.onCallPage.create({ data: { organizationId, incidentId: incident.id, policyId: policy.id, status: "triggered", stepIndex: 0, triggeredAt: now, nextEscalationAt: plan.nextEscalationAt } }).catch(() => null);
      if (!page) continue; // another tick opened it first
      await event(organizationId, page.id, "triggered", [], null, `${incident.severity} incident opened`);
      let userIds: string[];
      try {
        ({ userIds } = await pageStep({ organizationId, pageId: page.id, steps: steps.value, index: 0, incident, escalated: false, send, now }));
      } catch {
        // Nobody was paged (e.g. a database blip). Remove the page so the next
        // tick opens it again and pages step one, instead of leaving a page
        // that waits silently for its first escalation.
        await prisma.onCallPage.deleteMany({ where: { id: page.id, stepIndex: 0 } }).catch(() => undefined);
        result.failed = (result.failed ?? 0) + 1;
        continue;
      }
      await prisma.onCallPage.update({ where: { id: page.id }, data: { currentUserIds: userIds, notifiedUserIds: userIds } }).catch(() => undefined);
      await audit(organizationId, "on_call.page_triggered", page.id, `Paged ${userIds.length} ${userIds.length === 1 ? "person" : "people"} for a ${incident.severity} incident`);
      result.opened++;
    }
  }

  // 3. Escalate triggered pages whose next step is due.
  const due = await prisma.onCallPage.findMany({ where: { status: "triggered", nextEscalationAt: { lte: now } }, take: 200, select: { id: true, organizationId: true, incidentId: true, policyId: true, stepIndex: true, triggeredAt: true, notifiedUserIds: true } });
  for (const page of due) {
    const policy = policies.find((p) => p.id === page.policyId);
    const steps = policy ? parseSteps(policy.stepsJson) : null;
    const incident = await prisma.deploymentIncident.findFirst({ where: { id: page.incidentId, organizationId: page.organizationId }, select: { title: true, severity: true, summary: true, releaseId: true } });
    if (!policy || !steps?.ok || !incident) {
      await prisma.onCallPage.updateMany({ where: { id: page.id, status: "triggered" }, data: { nextEscalationAt: null } });
      continue;
    }
    const plan = escalationAt(steps.value, policy.repeatTimes, page.triggeredAt, now);
    if (!plan || plan.index <= page.stepIndex) {
      await prisma.onCallPage.updateMany({ where: { id: page.id, status: "triggered" }, data: { nextEscalationAt: plan?.nextEscalationAt ?? null } });
      continue;
    }
    // Claim the step first so two ticks can't page it twice.
    const claimed = await prisma.onCallPage.updateMany({ where: { id: page.id, status: "triggered", stepIndex: page.stepIndex }, data: { stepIndex: plan.index, nextEscalationAt: plan.nextEscalationAt } });
    if (claimed.count !== 1) continue;
    await event(page.organizationId, page.id, "escalated", [], null, `Step ${(plan.index % steps.value.length) + 1}${plan.index >= steps.value.length ? `, repeat ${Math.floor(plan.index / steps.value.length)}` : ""}`);
    let userIds: string[];
    try {
      ({ userIds } = await pageStep({ organizationId: page.organizationId, pageId: page.id, steps: steps.value, index: plan.index, incident, escalated: true, send, now }));
    } catch {
      // Give the step back so the next tick pages it, and keep escalating everyone else's pages.
      await prisma.onCallPage.updateMany({ where: { id: page.id, status: "triggered", stepIndex: plan.index }, data: { stepIndex: page.stepIndex, nextEscalationAt: now } }).catch(() => undefined);
      result.failed = (result.failed ?? 0) + 1;
      continue;
    }
    await prisma.onCallPage.update({ where: { id: page.id }, data: { currentUserIds: userIds, notifiedUserIds: [...new Set([...page.notifiedUserIds, ...userIds])] } }).catch(() => undefined);
    await audit(page.organizationId, "on_call.page_escalated", page.id, `Escalated a page to step ${(plan.index % steps.value.length) + 1}`);
    result.escalated++;
  }
  return result;
}

/** Acknowledge a page: stops escalation. Anyone who was paged, or an owner or admin, may. */
export async function acknowledgePage(input: { organizationId: string; pageId: string; userId: string; isAdmin: boolean; via: "cockpit" | "desktop" | "email" }): Promise<{ ok: true } | { ok: false; error: "page_not_found" | "page_not_yours" | "page_already_handled" }> {
  const page = await prisma.onCallPage.findFirst({ where: { id: input.pageId, organizationId: input.organizationId }, select: { id: true, status: true, notifiedUserIds: true } });
  if (!page) return { ok: false, error: "page_not_found" };
  if (!input.isAdmin && !page.notifiedUserIds.includes(input.userId)) return { ok: false, error: "page_not_yours" };
  const updated = await prisma.onCallPage.updateMany({ where: { id: page.id, status: "triggered" }, data: { status: "acknowledged", acknowledgedByUserId: input.userId, acknowledgedAt: new Date(), nextEscalationAt: null } });
  if (updated.count !== 1) return { ok: false, error: "page_already_handled" };
  await event(input.organizationId, page.id, "acknowledged", [input.userId], input.via);
  await audit(input.organizationId, "on_call.page_acknowledged", page.id, `Acknowledged a page from the ${input.via === "email" ? "email link" : input.via}`, input.userId);
  return { ok: true };
}

type PageActionError = "page_not_found" | "page_not_yours" | "page_already_handled";
const actorName = async (userId: string) => (await prisma.user.findFirst({ where: { id: userId }, select: { name: true, email: true } }).catch(() => null))?.name?.trim() || "A teammate";

/**
 * "Escalate now": the person paged (or an owner or admin) sends the page to the next step straight away
 * instead of waiting for its time. Later steps keep their original times.
 */
export async function escalatePageNow(input: { organizationId: string; pageId: string; userId: string; isAdmin: boolean; via: "cockpit" | "desktop" }, send: SendEmail = resendSend, now = new Date()): Promise<{ ok: true; userIds: string[] } | { ok: false; error: PageActionError | "no_next_step" }> {
  const page = await prisma.onCallPage.findFirst({ where: { id: input.pageId, organizationId: input.organizationId }, select: { id: true, status: true, incidentId: true, policyId: true, stepIndex: true, triggeredAt: true, notifiedUserIds: true } });
  if (!page) return { ok: false, error: "page_not_found" };
  if (!input.isAdmin && !page.notifiedUserIds.includes(input.userId)) return { ok: false, error: "page_not_yours" };
  if (page.status !== "triggered") return { ok: false, error: "page_already_handled" };
  const policy = await prisma.onCallEscalationPolicy.findFirst({ where: { id: page.policyId, organizationId: input.organizationId }, select: { stepsJson: true, repeatTimes: true } });
  const steps = policy ? parseSteps(policy.stepsJson) : null;
  const incident = await prisma.deploymentIncident.findFirst({ where: { id: page.incidentId, organizationId: input.organizationId }, select: { title: true, severity: true, summary: true, releaseId: true } });
  const plan = policy && steps?.ok ? escalateNowPlan(steps.value, policy.repeatTimes, page.triggeredAt, page.stepIndex) : null;
  if (!plan || !steps?.ok || !incident) return { ok: false, error: "no_next_step" };
  // Claim the step first, exactly like the timed escalation, so a tick at the same moment can't page it twice.
  const claimed = await prisma.onCallPage.updateMany({ where: { id: page.id, status: "triggered", stepIndex: page.stepIndex }, data: { stepIndex: plan.index, nextEscalationAt: plan.nextEscalationAt } });
  if (claimed.count !== 1) return { ok: false, error: "page_already_handled" };
  const who = await actorName(input.userId);
  await event(input.organizationId, page.id, "escalated", [input.userId], input.via, `${who} escalated it now to step ${(plan.index % steps.value.length) + 1}`);
  const { userIds } = await pageStep({ organizationId: input.organizationId, pageId: page.id, steps: steps.value, index: plan.index, incident, escalated: true, send, now });
  await prisma.onCallPage.update({ where: { id: page.id }, data: { currentUserIds: userIds, notifiedUserIds: [...new Set([...page.notifiedUserIds, ...userIds])] } }).catch(() => undefined);
  await audit(input.organizationId, "on_call.page_escalated", page.id, `Escalated a page to step ${(plan.index % steps.value.length) + 1} by hand`, input.userId);
  return { ok: true, userIds };
}

/**
 * "Reassign": the person paged (or an owner or admin) hands the page to one named member, who is paged at
 * once. Escalation keeps its times, so if the new person doesn't answer either the next step still fires.
 */
export async function reassignPage(input: { organizationId: string; pageId: string; userId: string; isAdmin: boolean; toUserId: string; via: "cockpit" | "desktop" }, send: SendEmail = resendSend): Promise<{ ok: true } | { ok: false; error: PageActionError | "participant_not_member" | "reassign_same_person" }> {
  const page = await prisma.onCallPage.findFirst({ where: { id: input.pageId, organizationId: input.organizationId }, select: { id: true, status: true, incidentId: true, currentUserIds: true, notifiedUserIds: true } });
  if (!page) return { ok: false, error: "page_not_found" };
  if (!input.isAdmin && !page.notifiedUserIds.includes(input.userId)) return { ok: false, error: "page_not_yours" };
  if (page.status !== "triggered") return { ok: false, error: "page_already_handled" };
  if (page.currentUserIds.length === 1 && page.currentUserIds[0] === input.toUserId) return { ok: false, error: "reassign_same_person" };
  if (!(await memberIdsOf(input.organizationId)).has(input.toUserId)) return { ok: false, error: "participant_not_member" };
  const incident = await prisma.deploymentIncident.findFirst({ where: { id: page.incidentId, organizationId: input.organizationId }, select: { title: true, severity: true, summary: true, releaseId: true } });
  if (!incident) return { ok: false, error: "page_not_found" };
  const moved = await prisma.onCallPage.updateMany({ where: { id: page.id, status: "triggered" }, data: { currentUserIds: [input.toUserId], notifiedUserIds: [...new Set([...page.notifiedUserIds, input.toUserId])] } });
  if (moved.count !== 1) return { ok: false, error: "page_already_handled" };
  const who = await actorName(input.userId);
  await event(input.organizationId, page.id, "reassigned", [input.toUserId], input.via, `${who} handed it over`);
  await notify({ organizationId: input.organizationId, pageId: page.id, userIds: [input.toUserId], incident, escalated: false, send, lead: `${who} handed this page to you.` }).catch(() => []);
  await audit(input.organizationId, "on_call.page_reassigned", page.id, "Handed a page to another member", input.userId);
  return { ok: true };
}

/** What the email acknowledge page shows before the person confirms. */
export async function readPageForLink(token: unknown): Promise<{ ok: true; pageId: string; title: string; severity: string; status: string; cause: IncidentCause | null } | { ok: false }> {
  const secret = onCallTokenSecret();
  const claim = secret ? verifyAckToken(secret, token) : null;
  if (!claim) return { ok: false };
  const page = await prisma.onCallPage.findFirst({ where: { id: claim.pageId }, select: { id: true, organizationId: true, incidentId: true, status: true, notifiedUserIds: true } }).catch(() => null);
  if (!page || !page.notifiedUserIds.includes(claim.userId)) return { ok: false };
  const incident = await prisma.deploymentIncident.findFirst({ where: { id: page.incidentId, organizationId: page.organizationId }, select: { title: true, severity: true, releaseId: true } }).catch(() => null);
  if (!incident) return { ok: false };
  return { ok: true, pageId: page.id, title: incident.title, severity: incident.severity, status: page.status, cause: await describeIncidentCause(page.organizationId, incident.releaseId).catch(() => null) };
}

/** Acknowledge from the signed email link. The person must still be a member of the workspace. */
export async function acknowledgeFromLink(token: unknown): Promise<"acknowledged" | "already_handled" | "invalid"> {
  const secret = onCallTokenSecret();
  const claim = secret ? verifyAckToken(secret, token) : null;
  if (!claim) return "invalid";
  const page = await prisma.onCallPage.findFirst({ where: { id: claim.pageId }, select: { organizationId: true } }).catch(() => null);
  if (!page) return "invalid";
  const member = await prisma.orgMembership.findFirst({ where: { organizationId: page.organizationId, userId: claim.userId, acceptedAt: { not: null } }, select: { id: true } }).catch(() => null);
  if (!member) return "invalid";
  const result = await acknowledgePage({ organizationId: page.organizationId, pageId: claim.pageId, userId: claim.userId, isAdmin: false, via: "email" });
  return result.ok ? "acknowledged" : result.error === "page_already_handled" ? "already_handled" : "invalid";
}
