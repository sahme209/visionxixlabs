/**
 * V19 Support conversations: storage, the agent turn, and the reply.
 *
 * A conversation is a Lead row (source "contact", "support_email" or "support_chat"),
 * so the founder console's contact list shows every conversation with no new table.
 * Its transcript and state live under fullPayload.support; every turn writes an
 * AuditLog entry with what V19 Support did.
 */
import "server-only";
import { prisma } from "@/lib/db";
import { logAudit } from "@/lib/security/auditLog";
import { redactSecrets } from "@/lib/security/secretRedaction";
import { runSupportTurn, type SupportConversationState, type SupportDeps, type SupportTurnResult } from "./agent";
import type { SupportChannel } from "./kernel";
import { liveSupportDeps, sendSupportEmail } from "./tools.server";

export const SUPPORT_LEAD_SOURCE: Record<SupportChannel, string> = { email: "support_email", chat: "support_chat", contact_form: "contact" };
const MAX_MESSAGES = 60;
const EMAIL_THREAD_WINDOW_MS = 14 * 86_400_000;

export interface SupportMessageRecord { role: "customer" | "v19_support"; text: string; at: string; intent?: string; status?: string }
export interface SupportPayload {
  channel: SupportChannel;
  state: SupportConversationState;
  status: SupportTurnResult["status"] | "new";
  intent: string | null;
  escalation: string | null;
  lastActions: string[];
  messages: SupportMessageRecord[];
  lastMessageId?: string | null;
  aiReworded?: number;
}

export function readSupportPayload(raw: unknown, channel: SupportChannel): SupportPayload {
  const s = raw && typeof raw === "object" ? (raw as { support?: unknown }).support : null;
  const p = s && typeof s === "object" ? (s as Partial<SupportPayload>) : {};
  return {
    channel: p.channel ?? channel,
    state: { humanAsks: Number(p.state?.humanAsks) || 0, needsDetailCount: Number(p.state?.needsDetailCount) || 0 },
    status: p.status ?? "new",
    intent: p.intent ?? null,
    escalation: p.escalation ?? null,
    lastActions: Array.isArray(p.lastActions) ? p.lastActions : [],
    messages: Array.isArray(p.messages) ? p.messages.slice(-MAX_MESSAGES) : [],
    lastMessageId: p.lastMessageId ?? null,
    aiReworded: Number(p.aiReworded) || 0,
  };
}

export interface HandleSupportMessageInput {
  channel: SupportChannel;
  fromEmail: string;
  fromName: string | null;
  subject: string;
  text: string;
  sessionEmail?: string | null;
  /** Contact form: the lead the form already created. Chat: the conversation id the widget holds. */
  leadId?: string | null;
  /** Email: Message-ID of the inbound mail, for threading the reply. */
  messageId?: string | null;
}

export interface HandledSupportMessage { leadId: string; result: SupportTurnResult; delivered: boolean | null }

export async function handleSupportMessage(input: HandleSupportMessageInput, deps: SupportDeps = liveSupportDeps()): Promise<HandledSupportMessage> {
  const email = input.fromEmail.trim().toLowerCase();
  const text = redactSecrets(input.text).slice(0, 8_000);
  const source = SUPPORT_LEAD_SOURCE[input.channel];

  let lead = input.leadId ? await prisma.lead.findUnique({ where: { id: input.leadId } }) : null;
  if (lead && (lead.source !== source || lead.email.toLowerCase() !== email)) lead = null;
  if (!lead && input.channel === "email") {
    lead = await prisma.lead.findFirst({ where: { source, email, updatedAt: { gte: new Date(Date.now() - EMAIL_THREAD_WINDOW_MS) } }, orderBy: { updatedAt: "desc" } });
  }
  if (!lead) {
    lead = await prisma.lead.create({ data: { email, name: input.fromName, source, status: "created", fullPayload: { name: input.fromName, email, message: text.slice(0, 2_000), subject: input.subject.slice(0, 200) } } });
  }

  const payload = readSupportPayload(lead.fullPayload, input.channel);
  const result = await runSupportTurn({
    channel: input.channel, leadId: lead.id, fromEmail: email, fromName: input.fromName, subject: input.subject, text,
    sessionEmail: input.sessionEmail ?? null, state: payload.state,
  }, deps);

  const now = new Date().toISOString();
  const messages: SupportMessageRecord[] = [...payload.messages, { role: "customer" as const, text: text.slice(0, 4_000), at: now, intent: result.intent }];
  if (result.reply) messages.push({ role: "v19_support", text: result.reply, at: now, status: result.status });

  let delivered: boolean | null = null;
  if (result.reply && input.channel !== "chat") {
    const subject = input.channel === "email" && input.subject ? (/^re:/i.test(input.subject) ? input.subject : `Re: ${input.subject}`) : result.subject ?? "V19 Support";
    delivered = await sendSupportEmail({ to: email, subject, text: result.reply, inReplyTo: input.messageId ?? payload.lastMessageId ?? null });
  }

  const current = (await prisma.lead.findUnique({ where: { id: lead.id }, select: { fullPayload: true } }))?.fullPayload as Record<string, unknown> | null;
  const nextSupport: SupportPayload = {
    channel: input.channel, state: result.state, status: result.status, intent: result.intent, escalation: result.escalation ?? payload.escalation,
    lastActions: result.actions, messages: messages.slice(-MAX_MESSAGES), lastMessageId: input.messageId ?? payload.lastMessageId ?? null,
    aiReworded: (payload.aiReworded ?? 0) + (result.aiReworded ? 1 : 0),
  };
  await prisma.lead.update({
    where: { id: lead.id },
    data: {
      status: result.status === "escalated" ? "support_escalated" : result.status === "resolved" ? "support_resolved" : "support_open",
      fullPayload: { ...(current ?? {}), agentStatus: result.status.toUpperCase(), support: nextSupport } as object,
    },
  });
  await logAudit({ leadId: lead.id, action: "support_turn", actor: "system", metadata: { channel: input.channel, intent: result.intent, status: result.status, outcome: result.outcome, escalation: result.escalation, actions: result.actions, delivered, aiReworded: result.aiReworded } });
  return { leadId: lead.id, result, delivered };
}
