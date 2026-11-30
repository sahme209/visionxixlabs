import "server-only";

import { prisma } from "@/lib/db";
import { evaluateChangeTicket, parseChangeTicketRule, type ChangeTicketGate } from "./changeTickets";

/** Apply an environment's change-ticket rule to a deploy. Storage failures fail closed. */
export async function changeTicketGate(input: { organizationId: string; changeTicketRule: unknown; environmentSlug: string; ticketKey: string | null; commitSha: string; now: Date }): Promise<ChangeTicketGate | { ok: false; error: "change_tickets_unavailable" }> {
  const rule = parseChangeTicketRule(input.changeTicketRule);
  if (rule === null || rule === "unreadable" || !input.ticketKey?.trim()) return evaluateChangeTicket({ rule, ticketKey: input.ticketKey, latest: null, environmentSlug: input.environmentSlug, commitSha: input.commitSha, now: input.now });
  try {
    const latest = await prisma.changeTicketRecord.findFirst({
      where: { organizationId: input.organizationId, provider: rule.provider, ticketKey: input.ticketKey.trim() },
      orderBy: { createdAt: "desc" },
      select: { provider: true, ticketKey: true, state: true, environmentSlug: true, commitSha: true, windowStart: true, windowEnd: true, createdAt: true },
    });
    return evaluateChangeTicket({ rule, ticketKey: input.ticketKey, latest, environmentSlug: input.environmentSlug, commitSha: input.commitSha, now: input.now });
  } catch {
    return { ok: false, error: "change_tickets_unavailable" };
  }
}
