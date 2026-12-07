import "server-only";

import { prisma } from "@/lib/db";
import { decidingRecord, evaluateChangeTicket, parseChangeTicketRule, type ChangeTicketGate } from "./changeTickets";
import { readServiceNowChange } from "./serviceNowChangeVerifier";
import { gateRecord, parseApprovals, parseTicketKey } from "@/lib/changeTickets/v19/ticketKernel";
import { createServiceNowTicketConnectionReader, type ServiceNowTicketConnectionRepository } from "@/lib/desktop/serviceNowTicketConnection";

/**
 * Apply an environment's change-ticket rule to a deploy (or runbook run). Storage failures fail closed.
 * Beyond the ticket's own state it enforces separation of duties (the person deploying can't have made
 * the API key that recorded the approval) and, unless the rule says reusable, one deployment per ticket
 * in an environment (a failed deployment doesn't count).
 */
/** The workspace's ServiceNow connection (read-only catalog credential), then the change itself. */
async function readLiveServiceNowChange(organizationId: string, number: string) {
  try {
    const reader = createServiceNowTicketConnectionReader(prisma as unknown as ServiceNowTicketConnectionRepository);
    const signal = AbortSignal.timeout(15_000);
    const scope = { organizationId } as unknown as Parameters<typeof reader.readConnection>[0];
    const connection = await reader.readConnection(scope, signal);
    if (!connection) return { ok: false as const, error: "servicenow_verification_unavailable" as const };
    const credential = await reader.readCatalogCredential(scope, connection, signal);
    return await readServiceNowChange({ instanceOrigin: credential.instanceOrigin, accessToken: credential.accessToken, number, signal });
  } catch {
    return { ok: false as const, error: "servicenow_verification_unavailable" as const };
  }
}

export async function changeTicketGate(input: {
  organizationId: string; changeTicketRule: unknown; environmentSlug: string; ticketKey: string | null; commitSha: string | null; now: Date;
  /** Who is deploying or running; used for separation of duties. */
  actorUserId?: string;
  /** Set for deployments, so a ticket covers one deployment here (the reservation being made is excluded). */
  environmentId?: string; excludeExecutionId?: string;
}, deps: { readLive?: (organizationId: string, number: string) => ReturnType<typeof readServiceNowChange> } = {}): Promise<ChangeTicketGate | { ok: false; error: "change_tickets_unavailable" }> {
  const rule = parseChangeTicketRule(input.changeTicketRule);
  if (rule === null || rule === "unreadable" || !input.ticketKey?.trim()) return evaluateChangeTicket({ rule, ticketKey: input.ticketKey, latest: null, environmentSlug: input.environmentSlug, commitSha: input.commitSha, now: input.now });
  const ticketKey = input.ticketKey.trim();
  if (rule.provider === "v19") return v19TicketGate({ ...input, ticketKey: ticketKey.toUpperCase() }, rule);
  try {
    const records = await prisma.changeTicketRecord.findMany({
      where: { organizationId: input.organizationId, provider: rule.provider, ticketKey },
      orderBy: { createdAt: "desc" }, take: 200,
      select: { provider: true, ticketKey: true, state: true, environmentSlug: true, commitSha: true, windowStart: true, windowEnd: true, createdAt: true, sourceUpdatedAt: true, recordedByApiKeyId: true },
    });
    // With verify: "servicenow", ServiceNow itself is read now. It decides when nothing was pushed, and
    // when something was pushed both must agree (approved in ServiceNow AND by the recorded state).
    let live: Awaited<ReturnType<typeof readServiceNowChange>> | null = null;
    if (rule.verify === "servicenow") {
      live = await (deps.readLive ?? readLiveServiceNowChange)(input.organizationId, ticketKey);
      if (!live.ok) return { ok: false, error: live.error, ticketKey };
      if (live.record.state !== "approved") return { ok: false, error: "servicenow_change_not_approved", ticketKey, state: live.record.state };
      const liveCheck = evaluateChangeTicket({ rule, ticketKey, latest: live.record, environmentSlug: input.environmentSlug, commitSha: input.commitSha, now: input.now });
      if (!liveCheck.ok) return liveCheck;
    }
    const latest = decidingRecord(records);
    if (!latest && live?.ok) {
      // Keep what ServiceNow said as evidence; nothing was pushed for this ticket.
      await prisma.changeTicketRecord.create({ data: { organizationId: input.organizationId, provider: "servicenow", ticketKey, state: live.record.state, windowStart: live.record.windowStart, windowEnd: live.record.windowEnd, approvedBy: live.record.approvedBy, sourceUpdatedAt: live.record.sourceUpdatedAt ?? null } }).catch(() => undefined);
    }
    const decided = latest ? evaluateChangeTicket({ rule, ticketKey, latest, environmentSlug: input.environmentSlug, commitSha: input.commitSha, now: input.now }) : live?.ok ? { ok: true as const, ticketKey } : evaluateChangeTicket({ rule, ticketKey, latest: null, environmentSlug: input.environmentSlug, commitSha: input.commitSha, now: input.now });
    if (!decided.ok) return decided;
    if (input.actorUserId && latest?.recordedByApiKeyId) {
      // Keys record who made them by email, so compare against the deployer's email (and id, for keys made by the system on someone's behalf).
      const key = await prisma.apiKey.findFirst({ where: { id: latest.recordedByApiKeyId, organizationId: input.organizationId }, select: { createdBy: true } });
      const actor = await prisma.user.findUnique({ where: { id: input.actorUserId }, select: { email: true } });
      const madeBy = key?.createdBy.trim().toLowerCase();
      if (!key || !actor || madeBy === input.actorUserId.toLowerCase() || (actor.email && madeBy === actor.email.trim().toLowerCase())) return { ok: false, error: "change_ticket_recorded_by_deployer", ticketKey };
    }
    if (input.environmentId && !rule.reusable) {
      const used = await prisma.deploymentExecution.findFirst({
        where: { organizationId: input.organizationId, environmentId: input.environmentId, changeTicket: ticketKey, ...(input.excludeExecutionId ? { id: { not: input.excludeExecutionId } } : {}), NOT: { status: "completed", conclusion: { not: "success" } } },
        select: { id: true },
      });
      if (used) return { ok: false, error: "change_ticket_already_used", ticketKey };
    }
    return decided;
  } catch {
    return { ok: false, error: "change_tickets_unavailable" };
  }
}

/**
 * V19's own change tickets: the ticket row itself is the record. Separation of duties: whoever deploys
 * must not be one of the people who approved it (the requester can never approve, so a requester may
 * deploy their own approved change).
 */
async function v19TicketGate(input: { organizationId: string; environmentSlug: string; ticketKey: string; commitSha: string | null; now: Date; actorUserId?: string; environmentId?: string; excludeExecutionId?: string }, rule: Exclude<ReturnType<typeof parseChangeTicketRule>, null | "unreadable">): Promise<ChangeTicketGate | { ok: false; error: "change_tickets_unavailable" }> {
  const number = parseTicketKey(input.ticketKey);
  if (number === null) return evaluateChangeTicket({ rule, ticketKey: input.ticketKey, latest: null, environmentSlug: input.environmentSlug, commitSha: input.commitSha, now: input.now });
  try {
    const t = await prisma.v19ChangeTicket.findUnique({ where: { organizationId_number: { organizationId: input.organizationId, number } }, select: { number: true, state: true, environmentSlug: true, commitSha: true, windowStart: true, windowEnd: true, createdAt: true, updatedAt: true, approvals: true } });
    const decided = evaluateChangeTicket({ rule, ticketKey: input.ticketKey, latest: t ? gateRecord(t) : null, environmentSlug: input.environmentSlug, commitSha: input.commitSha, now: input.now });
    if (!decided.ok || !t) return decided;
    if (input.actorUserId && parseApprovals(t.approvals).some((a) => a.userId === input.actorUserId)) return { ok: false, error: "change_ticket_approved_by_deployer", ticketKey: input.ticketKey };
    if (input.environmentId && !rule.reusable) {
      const used = await prisma.deploymentExecution.findFirst({
        where: { organizationId: input.organizationId, environmentId: input.environmentId, changeTicket: { equals: input.ticketKey, mode: "insensitive" }, ...(input.excludeExecutionId ? { id: { not: input.excludeExecutionId } } : {}), NOT: { status: "completed", conclusion: { not: "success" } } },
        select: { id: true },
      });
      if (used) return { ok: false, error: "change_ticket_already_used", ticketKey: input.ticketKey };
    }
    return decided;
  } catch {
    return { ok: false, error: "change_tickets_unavailable" };
  }
}
