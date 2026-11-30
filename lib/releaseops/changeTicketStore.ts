import "server-only";

import { prisma } from "@/lib/db";
import { decidingRecord, evaluateChangeTicket, parseChangeTicketRule, type ChangeTicketGate } from "./changeTickets";

/**
 * Apply an environment's change-ticket rule to a deploy (or runbook run). Storage failures fail closed.
 * Beyond the ticket's own state it enforces separation of duties (the person deploying can't have made
 * the API key that recorded the approval) and, unless the rule says reusable, one deployment per ticket
 * in an environment (a failed deployment doesn't count).
 */
export async function changeTicketGate(input: {
  organizationId: string; changeTicketRule: unknown; environmentSlug: string; ticketKey: string | null; commitSha: string | null; now: Date;
  /** Who is deploying or running; used for separation of duties. */
  actorUserId?: string;
  /** Set for deployments, so a ticket covers one deployment here (the reservation being made is excluded). */
  environmentId?: string; excludeExecutionId?: string;
}): Promise<ChangeTicketGate | { ok: false; error: "change_tickets_unavailable" }> {
  const rule = parseChangeTicketRule(input.changeTicketRule);
  if (rule === null || rule === "unreadable" || !input.ticketKey?.trim()) return evaluateChangeTicket({ rule, ticketKey: input.ticketKey, latest: null, environmentSlug: input.environmentSlug, commitSha: input.commitSha, now: input.now });
  const ticketKey = input.ticketKey.trim();
  try {
    const records = await prisma.changeTicketRecord.findMany({
      where: { organizationId: input.organizationId, provider: rule.provider, ticketKey },
      orderBy: { createdAt: "desc" }, take: 200,
      select: { provider: true, ticketKey: true, state: true, environmentSlug: true, commitSha: true, windowStart: true, windowEnd: true, createdAt: true, sourceUpdatedAt: true, recordedByApiKeyId: true },
    });
    const latest = decidingRecord(records);
    const decided = evaluateChangeTicket({ rule, ticketKey, latest, environmentSlug: input.environmentSlug, commitSha: input.commitSha, now: input.now });
    if (!decided.ok) return decided;
    if (input.actorUserId && latest?.recordedByApiKeyId) {
      const key = await prisma.apiKey.findFirst({ where: { id: latest.recordedByApiKeyId, organizationId: input.organizationId }, select: { createdBy: true } });
      if (!key || key.createdBy === input.actorUserId) return { ok: false, error: "change_ticket_recorded_by_deployer", ticketKey };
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
