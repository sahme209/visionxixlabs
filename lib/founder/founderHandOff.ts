/**
 * Hand-off replies, IO side. Drafting asks V19's own model (V19_SUPPORT_AI_URL, $0 per reply);
 * sending goes out from V19 Support only after the founder's click, is added to the conversation,
 * marks it answered on the follow-up list and is audited. Founder access is checked by the route.
 */
import "server-only";
import { prisma } from "@/lib/db";
import { logAudit } from "@/lib/security/auditLog";
import { buildIndex, retrieve, type AnswerIndex } from "@/lib/support/answerKernel";
import { knowledgeEntries } from "@/lib/support/knowledgeBase";
import { polishWithV19Ai } from "@/lib/supportAgent/polish.server";
import { sendSupportEmail } from "@/lib/supportAgent/tools.server";
import { saveFounderDoc } from "./founderDocs";
import { editStats, readStoredPairs, type EditStats } from "./draftQuality";
import { allowedLinks, buildHandOffPrompt, checkReplyBody, composeHandOffEmail, type DraftCheck, type HandOffPassage } from "./handOffReply";
import { readFollowUpState, setAnswered } from "./leadFollowUps";
import { readConversation, SUPPORT_SOURCES, type Conversation } from "./supportOverview";

const FOLLOW_UPS = "lead-followups";
const MAX_MESSAGES = 60;
const MAX_PAIRS = 10;
const MAX_PROMPT = 12_000;

/** The latest accepted draft kept on the conversation, so the send can measure the founder's edit. */
type KeptDraft = { at: string; body: string; system: string; user: string };
function readKeptDraft(support: Record<string, unknown>): KeptDraft | null {
  const d = support.handOffDraft;
  if (!d || typeof d !== "object") return null;
  const r = d as Record<string, unknown>;
  return typeof r.at === "string" && typeof r.body === "string" && typeof r.system === "string" && typeof r.user === "string" ? { at: r.at, body: r.body, system: r.system, user: r.user } : null;
}
let index: AnswerIndex | null = null;

type Loaded = { conversation: Conversation; payload: Record<string, unknown>; support: Record<string, unknown>; subject: string | null };

async function load(leadId: string): Promise<Loaded | null> {
  const [row, doc] = await Promise.all([
    prisma.lead.findUnique({ where: { id: leadId }, select: { id: true, name: true, email: true, source: true, createdAt: true, updatedAt: true, fullPayload: true } }),
    prisma.founderBlueprint.findUnique({ where: { id: FOLLOW_UPS }, select: { document: true } }),
  ]);
  if (!row || !(row.source in SUPPORT_SOURCES)) return null;
  const conversation = readConversation({ ...row, createdAt: row.createdAt.toISOString(), updatedAt: row.updatedAt.toISOString() }, readFollowUpState(doc?.document).answered);
  if (!conversation?.waitingOnYou) return null;
  const payload = (row.fullPayload && typeof row.fullPayload === "object" ? row.fullPayload : {}) as Record<string, unknown>;
  const support = (payload.support && typeof payload.support === "object" ? payload.support : {}) as Record<string, unknown>;
  return { conversation, payload, support, subject: typeof payload.subject === "string" ? payload.subject.slice(0, 200) : null };
}

function passagesFor(c: Conversation): HandOffPassage[] {
  const last = c.messages.filter((m) => m.from === "customer").at(-1)?.text ?? c.topic ?? "";
  index ??= buildIndex(knowledgeEntries());
  return retrieve(index, last, 4).map((p) => ({ id: p.id, title: p.title, href: p.href, body: p.body }));
}

export type DraftResult = { kind: "drafted"; body: string } | { kind: "not_waiting" } | { kind: "ai_unavailable" } | { kind: "refused"; check: Exclude<DraftCheck, { ok: true }> };

export async function draftHandOffReply(leadId: string): Promise<DraftResult> {
  const loaded = await load(leadId);
  if (!loaded) return { kind: "not_waiting" };
  const c = loaded.conversation;
  const passages = passagesFor(c);
  const prompt = buildHandOffPrompt({ messages: c.messages, topic: c.topic, reason: c.escalation, passages });
  const raw = await polishWithV19Ai(prompt);
  if (raw === null) return { kind: "ai_unavailable" };
  const check = checkReplyBody(raw, allowedLinks(passages));
  if (check.ok) {
    // Keep the draft and the prompt it came from: the send measures the founder's edit against it and
    // keeps the pair as a training example. Best-effort: a failed write only means no measurement.
    const kept: KeptDraft = { at: new Date().toISOString(), body: check.body, system: prompt.system.slice(0, MAX_PROMPT), user: prompt.user.slice(0, MAX_PROMPT) };
    await prisma.lead.update({ where: { id: leadId }, data: { fullPayload: { ...loaded.payload, support: { ...loaded.support, handOffDraft: kept } } as object } }).catch(() => null);
  }
  await logAudit({ leadId, action: "support_handoff_drafted", actor: "admin", metadata: { accepted: check.ok, reason: check.ok ? null : check.reason } });
  return check.ok ? { kind: "drafted", body: check.body } : { kind: "refused", check };
}

export type SendResult =
  | { kind: "sent"; marked: boolean; version: number | null }
  | { kind: "not_waiting" } | { kind: "refused"; check: Exclude<DraftCheck, { ok: true }> } | { kind: "not_sent" };

export async function sendHandOffReply(input: { leadId: string; body: string; expectedVersion: number; founderEmail: string; edited: boolean }): Promise<SendResult> {
  const loaded = await load(input.leadId);
  if (!loaded) return { kind: "not_waiting" };
  const c = loaded.conversation;
  const check = checkReplyBody(input.body, allowedLinks(passagesFor(c)));
  if (!check.ok) return { kind: "refused", check };
  const text = composeHandOffEmail(check.body, c.name);
  const subject = loaded.subject ? (/^re:/i.test(loaded.subject) ? loaded.subject : `Re: ${loaded.subject}`) : `Re: ${c.topic ?? "your message to V19"}`;
  const lastMessageId = typeof loaded.support.lastMessageId === "string" ? loaded.support.lastMessageId : null;
  const delivered = await sendSupportEmail({ to: c.email, subject, text, inReplyTo: lastMessageId });
  if (!delivered) {
    await logAudit({ leadId: input.leadId, action: "support_handoff_reply_failed", actor: "admin", metadata: { by: input.founderEmail } });
    return { kind: "not_sent" };
  }
  const at = new Date();
  const draft = readKeptDraft(loaded.support);
  const edit: EditStats | null = draft ? editStats(draft.body, check.body) : null;
  const pairs = draft && edit
    ? [...readStoredPairs(loaded.support), { draftedAt: draft.at, sentAt: at.toISOString(), system: draft.system, user: draft.user, draft: draft.body, sent: check.body, editRatio: edit.editRatio }].slice(-MAX_PAIRS)
    : readStoredPairs(loaded.support);
  const { handOffDraft: _used, ...supportRest } = loaded.support;
  void _used;
  const messages = Array.isArray(loaded.support.messages) ? loaded.support.messages : [];
  const actions = Array.isArray(loaded.support.lastActions) ? loaded.support.lastActions.filter((a): a is string => typeof a === "string") : [];
  await prisma.lead.update({
    where: { id: input.leadId },
    data: { fullPayload: { ...loaded.payload, support: { ...supportRest, handOffPairs: pairs, messages: [...messages, { role: "v19_support", text, at: at.toISOString(), status: "escalated" }].slice(-MAX_MESSAGES), lastActions: [...actions, "A person on the team reviewed and sent a reply drafted by V19 Support."].slice(-10) } } as object },
  }).catch(() => null);
  const saved = await saveFounderDoc(FOLLOW_UPS, input.expectedVersion, input.founderEmail, `Answered by reviewed reply: lead ${input.leadId.slice(-6)}`,
    (current) => setAnswered(readFollowUpState(current), input.leadId, true, input.founderEmail, at)).catch(() => null);
  await logAudit({ leadId: input.leadId, action: "support_handoff_reply_sent", actor: "admin", metadata: { by: input.founderEmail, edited: input.edited, chars: check.body.length, marked: saved !== null, edit } });
  return { kind: "sent", marked: saved !== null, version: saved?.version ?? null };
}
