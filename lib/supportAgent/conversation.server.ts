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
import { finalizeReply, type SupportChannel } from "./kernel";
import { decideRating, isRatingValue, ratingFooter, readIncidentWatch, readRatings, recordRating, RATING_COMMENT_MAX, type IncidentWatch, type RatingRecord } from "./feedback";
import { composeReply, SITE } from "./replies";
import type { PreviousTurn } from "./followUp";
import { issueRatingToken, supportTokenSecret, verifyRatingToken } from "./tokens";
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
  /** "Did this solve it?" answers, one per rated reply. */
  ratings?: RatingRecord[];
  /** Set while V19 Support owes the customer a "it's fixed" follow-up. */
  incidentWatch?: IncidentWatch | null;
  /** How-to questions the documentation could not answer. */
  docsGaps?: Array<{ text: string; at: string }>;
}

const MAX_GAPS = 10;
const readGaps = (raw: unknown) => (Array.isArray(raw) ? raw : []).flatMap((g) => (g && typeof g === "object" && typeof (g as { text?: unknown }).text === "string" && typeof (g as { at?: unknown }).at === "string" ? [{ text: String((g as { text: string }).text).slice(0, 300), at: String((g as { at: string }).at).slice(0, 40) }] : [])).slice(-MAX_GAPS);

/** Rating link for the reply at 1-based position `reply`, or null when no signing secret is configured. */
export function ratingUrl(leadId: string, reply: number, now = new Date()): string | null {
  const token = ratingToken(leadId, reply, now);
  return token ? `${SITE}/support/rate?t=${encodeURIComponent(token)}` : null;
}

export function readSupportPayload(raw: unknown, channel: SupportChannel): SupportPayload {
  const s = raw && typeof raw === "object" ? (raw as { support?: unknown }).support : null;
  const p = s && typeof s === "object" ? (s as Partial<SupportPayload>) : {};
  return {
    channel: p.channel ?? channel,
    state: { humanAsks: Number(p.state?.humanAsks) || 0, needsDetailCount: Number(p.state?.needsDetailCount) || 0, linksSent: Number(p.state?.linksSent) || 0 },
    status: p.status ?? "new",
    intent: p.intent ?? null,
    escalation: p.escalation ?? null,
    lastActions: Array.isArray(p.lastActions) ? p.lastActions : [],
    messages: Array.isArray(p.messages) ? p.messages.slice(-MAX_MESSAGES) : [],
    lastMessageId: p.lastMessageId ?? null,
    aiReworded: Number(p.aiReworded) || 0,
    ratings: readRatings(p.ratings),
    incidentWatch: readIncidentWatch(p.incidentWatch),
    docsGaps: readGaps(p.docsGaps),
  };
}

/** The last turn of a stored conversation, or null for a new one. */
export function previousTurn(payload: SupportPayload): PreviousTurn | null {
  if (payload.status === "new" || !payload.intent) return null;
  const lastCustomer = [...payload.messages].reverse().find((m) => m.role === "customer");
  return { intent: payload.intent, status: payload.status, customerText: lastCustomer?.text ?? null };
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

export interface HandledSupportMessage {
  leadId: string; result: SupportTurnResult; delivered: boolean | null;
  /** Signed "Did this solve it?" token for this reply (answered replies only; null otherwise). */
  ratingToken: string | null;
}

/** Only an answer is worth rating: not a request for more detail, a hand-off or a "you're welcome". */
const rateable = (r: SupportTurnResult) => r.status === "resolved" && r.outcome !== "thanks" && Boolean(r.reply);

function ratingToken(leadId: string, reply: number, now = new Date()): string | null {
  const secret = supportTokenSecret();
  return secret ? issueRatingToken(secret, { leadId, reply }, now) : null;
}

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
    sessionEmail: input.sessionEmail ?? null, state: payload.state, previous: previousTurn(payload),
  }, deps);

  const now = new Date().toISOString();
  const messages: SupportMessageRecord[] = [...payload.messages, { role: "customer" as const, text: text.slice(0, 4_000), at: now, intent: result.intent }];
  if (result.reply) messages.push({ role: "v19_support", text: result.reply, at: now, status: result.status });

  let delivered: boolean | null = null;
  const replyNo = messages.filter((m) => m.role === "v19_support").length;
  const token = rateable(result) ? ratingToken(lead.id, replyNo) : null;
  if (result.reply && input.channel !== "chat") {
    const subject = input.channel === "email" && input.subject ? (/^re:/i.test(input.subject) ? input.subject : `Re: ${input.subject}`) : result.subject ?? "V19 Support";
    // Answered emails carry one "Did this solve it?" link for this exact reply.
    const rate = token ? `${SITE}/support/rate?t=${encodeURIComponent(token)}` : null;
    const text = rate ? `${result.reply}\n\n${ratingFooter(rate)}` : result.reply;
    delivered = await sendSupportEmail({ to: email, subject, text, inReplyTo: input.messageId ?? payload.lastMessageId ?? null });
  }

  const current = (await prisma.lead.findUnique({ where: { id: lead.id }, select: { fullPayload: true } }))?.fullPayload as Record<string, unknown> | null;
  const nextSupport: SupportPayload = {
    channel: input.channel, state: result.state, status: result.status, intent: result.intent, escalation: result.escalation ?? payload.escalation,
    lastActions: result.actions, messages: messages.slice(-MAX_MESSAGES), lastMessageId: input.messageId ?? payload.lastMessageId ?? null,
    aiReworded: (payload.aiReworded ?? 0) + (result.aiReworded ? 1 : 0),
    ratings: payload.ratings ?? [],
    incidentWatch: result.incidentProblems?.length ? { since: now, problems: result.incidentProblems } : result.intent === "incident_status" ? null : payload.incidentWatch ?? null,
    docsGaps: result.docsGap ? [...(payload.docsGaps ?? []), { text: result.docsGap, at: now }].slice(-MAX_GAPS) : payload.docsGaps ?? [],
  };
  await prisma.lead.update({
    where: { id: lead.id },
    data: {
      status: result.status === "escalated" ? "support_escalated" : result.status === "resolved" ? "support_resolved" : "support_open",
      fullPayload: { ...(current ?? {}), agentStatus: result.status.toUpperCase(), support: nextSupport } as object,
    },
  });
  await logAudit({ leadId: lead.id, action: "support_turn", actor: "system", metadata: { channel: input.channel, intent: result.intent, status: result.status, outcome: result.outcome, escalation: result.escalation, actions: result.actions, delivered, aiReworded: result.aiReworded } });
  return { leadId: lead.id, result, delivered, ratingToken: token };
}

// ---------------------------------------------------------------------------
// "Did this solve it?" ratings
// ---------------------------------------------------------------------------

export type RateResult =
  | { kind: "invalid" }
  | { kind: "unavailable" }
  | { kind: "needs_comment" }
  | { kind: "unchanged"; value: "solved" | "not_solved" }
  | { kind: "thanks" }
  /** `reply` is the new answer (shown in chat; also emailed on other channels). */
  | { kind: "reopened"; delivered: boolean | null; reply: string | null; ratingToken: string | null }
  | { kind: "escalated"; reply: string };

/** Reads a rating link without changing anything (for the page that shows the two choices). */
export async function describeRatingToken(token: unknown): Promise<{ ok: true; alreadyRated: "solved" | "not_solved" | null } | { ok: false }> {
  const secret = supportTokenSecret();
  const claims = secret ? verifyRatingToken(secret, token) : null;
  if (!claims) return { ok: false };
  try {
    const lead = await prisma.lead.findUnique({ where: { id: claims.leadId }, select: { source: true, fullPayload: true } });
    const channel = lead ? (Object.entries(SUPPORT_LEAD_SOURCE).find(([, v]) => v === lead.source)?.[0] as SupportChannel | undefined) : undefined;
    if (!lead || !channel) return { ok: false };
    const prior = readSupportPayload(lead.fullPayload, channel).ratings?.filter((r) => r.reply === claims.reply).at(-1);
    return { ok: true, alreadyRated: prior?.value ?? null };
  } catch {
    return { ok: false };
  }
}

/**
 * Applies one rating from a signed link. "Not solved" with a note is answered like a new message;
 * a second "not solved" passes the conversation to a person and tells the customer so.
 */
export async function rateConversation(input: { token: unknown; value: unknown; comment?: unknown }, deps: SupportDeps = liveSupportDeps()): Promise<RateResult> {
  const secret = supportTokenSecret();
  const claims = secret ? verifyRatingToken(secret, input.token) : null;
  if (!claims || !isRatingValue(input.value)) return { kind: "invalid" };
  const value = input.value;
  const comment = redactSecrets(typeof input.comment === "string" ? input.comment : "").slice(0, RATING_COMMENT_MAX);

  const lead = await prisma.lead.findUnique({ where: { id: claims.leadId } }).catch(() => null);
  const channel = lead ? (Object.entries(SUPPORT_LEAD_SOURCE).find(([, v]) => v === lead.source)?.[0] as SupportChannel | undefined) : undefined;
  if (!lead || !channel) return { kind: "invalid" };
  const payload = readSupportPayload(lead.fullPayload, channel);
  if (claims.reply > payload.messages.filter((m) => m.role === "v19_support").length) return { kind: "invalid" };

  const ratings = payload.ratings ?? [];
  const decision = decideRating(ratings, { reply: claims.reply, value, comment }, payload.status === "escalated");
  if (decision.kind === "needs_comment") return { kind: "needs_comment" };

  const now = new Date().toISOString();
  const nextRatings = recordRating(ratings, { reply: claims.reply, value, at: now, ...(value === "not_solved" ? { comment: comment.trim() } : {}) });
  const save = async (support: SupportPayload, status?: string) => {
    const current = (await prisma.lead.findUnique({ where: { id: lead.id }, select: { fullPayload: true } }))?.fullPayload as Record<string, unknown> | null;
    await prisma.lead.update({ where: { id: lead.id }, data: { ...(status ? { status } : {}), fullPayload: { ...(current ?? {}), support } as object } });
  };

  if (decision.kind === "unchanged") {
    if (nextRatings.length !== ratings.length || value === "not_solved") await save({ ...payload, ratings: nextRatings });
    return { kind: "unchanged", value };
  }
  await logAudit({ leadId: lead.id, action: "support_rated", actor: "system", metadata: { channel, reply: claims.reply, value, decision: decision.kind } });

  if (decision.kind === "thank") {
    await save({ ...payload, ratings: nextRatings, status: payload.status === "needs_info" ? "resolved" : payload.status }, payload.status === "needs_info" ? "support_resolved" : undefined);
    return { kind: "thanks" };
  }

  if (decision.kind === "reopen") {
    await save({ ...payload, ratings: nextRatings });
    const handled = await handleSupportMessage({ channel, fromEmail: lead.email, fromName: lead.name, subject: "Still not solved", text: comment, leadId: lead.id }, deps);
    return { kind: "reopened", delivered: handled.delivered, reply: handled.result.reply, ratingToken: handled.ratingToken };
  }

  // escalate
  await deps.notifyFounder({ reason: "customer_unsatisfied", leadId: lead.id, customerEmail: lead.email, channel, subject: "Customer says it is still not solved", text: comment, detail: `rated reply ${claims.reply} as not solved; an earlier answer was also rated not solved` });
  const composed = composeReply({ kind: "escalated", reason: "customer_unsatisfied" });
  const reply = finalizeReply({ body: composed.body, greetingName: lead.name, disclose: false });
  const delivered = channel === "chat" ? null : await sendSupportEmail({ to: lead.email, subject: composed.subject, text: reply, inReplyTo: payload.lastMessageId ?? null });
  const messages: SupportMessageRecord[] = [...payload.messages, { role: "customer" as const, text: comment, at: now, intent: payload.intent ?? undefined }, { role: "v19_support" as const, text: reply, at: now, status: "escalated" }].slice(-MAX_MESSAGES);
  await save({ ...payload, ratings: nextRatings, messages, status: "escalated", escalation: "customer_unsatisfied", lastActions: ["Customer rated a second answer as not solved.", "Passed to the founder: customer_unsatisfied."] }, "support_escalated");
  await logAudit({ leadId: lead.id, action: "support_turn", actor: "system", metadata: { channel, intent: payload.intent, status: "escalated", outcome: "escalated", escalation: "customer_unsatisfied", actions: ["rating escalation"], delivered, aiReworded: false } });
  return { kind: "escalated", reply };
}
