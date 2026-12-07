/**
 * How V19 Support (the AI support agent) is doing, for the founder (pure). Read-only: the agent
 * itself lives in lib/supportAgent; this only reads the conversations it stored on Lead rows and
 * the answered marks from Run the business, and turns them into counts and transcripts.
 */
import { isSupportIntent, type SupportChannel, type SupportIntent } from "@/lib/supportAgent/kernel";
import { ESCALATION_LABEL, type EscalationReason } from "@/lib/supportAgent/policy";
import { knowledgeGaps, readIncidentWatch, readRatings, type KnowledgeGap, type RatingValue } from "@/lib/supportAgent/feedback";

export const SUPPORT_SOURCES: Record<string, SupportChannel> = { support_email: "email", support_chat: "chat", contact: "contact_form" };
export const CHANNEL_TEXT: Record<SupportChannel, string> = { email: "Email", chat: "In-app chat", contact_form: "Contact form" };

export type ConversationStatus = "resolved" | "needs_info" | "escalated" | "awaiting_confirmation" | "ignored";
export const STATUS_TEXT: Record<ConversationStatus, string> = {
  resolved: "Answered by V19 Support",
  needs_info: "Waiting for the customer",
  awaiting_confirmation: "Waiting for the customer to confirm",
  escalated: "Passed to you",
  ignored: "Ignored as unsolicited sales",
};

export const TOPIC_TEXT: Record<SupportIntent, string> = {
  spam: "Unsolicited sales", legal: "Legal", dmca: "Copyright (DMCA)", abuse_report: "Abuse report", security_report: "Security report",
  privacy_request: "Privacy request", mfa_lockout: "Locked out (two-step sign-in)", password_reset: "Password reset", email_verification: "Email verification",
  access_role: "Access and roles", refund_request: "Refund", cancel_subscription: "Cancel subscription", billing_question: "Billing question",
  incident_status: "Is V19 down?", vendor_questionnaire: "Vendor or security questionnaire", sales_custom: "Custom or sales request", pricing: "Pricing",
  bug_report: "Bug report", download_help: "Download help", thanks: "Thanks", how_to: "How to use V19",
};

export interface SupportLeadRow { id: string; name: string | null; email: string; source: string; createdAt: string; updatedAt: string; fullPayload: unknown }
export interface TranscriptMessage { from: "customer" | "v19_support"; text: string; at: string; topic: string | null }
export interface Conversation {
  id: string; name: string | null; email: string; channel: SupportChannel; createdAt: string; lastAt: string;
  status: ConversationStatus; topic: string | null; escalation: string | null; lastActions: string[];
  messages: TranscriptMessage[]; customerMessages: number; replies: number; aiReworded: number;
  /** Escalated and not yet marked answered on Run the business. */
  waitingOnYou: boolean; answeredAt: string | null;
  /** Latest "Did this solve it?" answer, if the customer gave one. */
  rating: RatingValue | null; ratingComment: string | null;
  /** Seconds from the first customer message to V19 Support's first reply; null without both. */
  firstReplySeconds: number | null;
  /** V19 Support owes this customer an "it's fixed" email. */
  awaitingIncidentFix: boolean;
  /** How-to questions the docs could not answer. */
  docsGaps: { text: string; at: string }[];
}

const STATUSES = new Set<string>(["resolved", "needs_info", "escalated", "awaiting_confirmation", "ignored"]);
const str = (v: unknown, max = 4_000) => (typeof v === "string" ? v.slice(0, max) : null);
const topicText = (v: unknown) => (isSupportIntent(v) ? TOPIC_TEXT[v] : null);
const escalationText = (v: unknown) => (typeof v === "string" ? (ESCALATION_LABEL as Record<string, string>)[v as EscalationReason] ?? v.replaceAll("_", " ") : null);

/** One stored conversation, or null when the lead is not a support conversation V19 Support has handled. */
export function readConversation(row: SupportLeadRow, answered: Record<string, { at: string }> = {}): Conversation | null {
  const channel = SUPPORT_SOURCES[row.source];
  const s = row.fullPayload && typeof row.fullPayload === "object" ? (row.fullPayload as { support?: unknown }).support : null;
  if (!channel || !s || typeof s !== "object") return null;
  const p = s as Record<string, unknown>;
  if (typeof p.status !== "string" || !STATUSES.has(p.status)) return null;
  const messages: TranscriptMessage[] = (Array.isArray(p.messages) ? p.messages : []).flatMap((m) => {
    if (!m || typeof m !== "object") return [];
    const r = m as Record<string, unknown>;
    const text = str(r.text);
    const at = str(r.at, 40);
    if ((r.role !== "customer" && r.role !== "v19_support") || text === null || at === null) return [];
    return [{ from: r.role, text, at, topic: r.role === "customer" ? topicText(r.intent) : null }];
  });
  const status = p.status as ConversationStatus;
  const answeredAt = answered[row.id]?.at ?? null;
  const ratings = readRatings(p.ratings).sort((a, b) => a.at.localeCompare(b.at));
  const latest = ratings.at(-1) ?? null;
  const firstCustomer = messages.find((m) => m.from === "customer");
  const firstReply = firstCustomer ? messages.find((m) => m.from === "v19_support" && m.at >= firstCustomer.at) : undefined;
  const firstReplySeconds = firstCustomer && firstReply ? Math.max(0, Math.round((Date.parse(firstReply.at) - Date.parse(firstCustomer.at)) / 1000)) : null;
  const docsGaps = (Array.isArray(p.docsGaps) ? p.docsGaps : []).flatMap((g) => {
    const r = g && typeof g === "object" ? (g as Record<string, unknown>) : null;
    const text = r ? str(r.text, 300) : null;
    const at = r ? str(r.at, 40) : null;
    return text && at ? [{ text, at }] : [];
  }).slice(-10);
  return {
    id: row.id, name: row.name, email: row.email, channel, createdAt: row.createdAt,
    lastAt: messages.at(-1)?.at ?? row.updatedAt,
    status, topic: topicText(p.intent), escalation: status === "escalated" ? escalationText(p.escalation) : null,
    lastActions: (Array.isArray(p.lastActions) ? p.lastActions : []).filter((a): a is string => typeof a === "string").slice(0, 10).map((a) => a.slice(0, 300)),
    messages, customerMessages: messages.filter((m) => m.from === "customer").length, replies: messages.filter((m) => m.from === "v19_support").length,
    aiReworded: Number(p.aiReworded) || 0,
    waitingOnYou: status === "escalated" && !answeredAt, answeredAt,
    rating: latest?.value ?? null, ratingComment: latest?.comment ?? null,
    firstReplySeconds: Number.isFinite(firstReplySeconds) ? firstReplySeconds : null,
    awaitingIncidentFix: readIncidentWatch(p.incidentWatch) !== null,
    docsGaps,
  };
}

export interface CountRow { label: string; conversations: number; passedToYou: number }
export interface SupportOverview {
  conversations: number; resolved: number; waitingOnCustomer: number; passedToYou: number; waitingOnYou: number; ignored: number;
  /** Share of finished conversations (answered or passed to you) V19 Support closed itself; null with none. */
  selfResolvedPercent: number | null;
  byChannel: CountRow[]; byTopic: CountRow[];
  needsYou: Conversation[]; recent: Conversation[];
  /** Customers' "Did this solve it?" answers (latest per conversation). */
  ratedSolved: number; ratedNotSolved: number;
  /** Share of rated conversations the customer said were solved; null with none rated. */
  solvedRatingPercent: number | null;
  /** Median and 90th-percentile seconds to V19 Support's first reply; null with no replies. */
  firstReplyMedianSeconds: number | null; firstReplyP90Seconds: number | null;
  /** Customers owed an "it's fixed" email once a live problem clears. */
  awaitingIncidentFix: number;
  /** Questions the documentation could not answer, grouped: the docs to write next. */
  knowledgeGaps: KnowledgeGap[];
  /** Latest "not solved" notes, newest first, so the founder sees what the AI is missing. */
  notSolved: Conversation[];
  /** Unusual-activity alerts the ops watchdog sent in the last 7 days (filled by the server reader). */
  unusualActivity: { label: string; detail: string; at: string }[];
  /** Version of the answered list, so the founder can mark a conversation answered from this page (filled by the server reader). */
  answeredVersion: number;
}

/** Nearest-rank percentile of a list of numbers; null when empty. */
export function percentile(values: readonly number[], p: number): number | null {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1))];
}

/** "45 sec", "3 min", "2.5 h" */
export function formatDuration(seconds: number | null): string {
  if (seconds === null) return "No data";
  if (seconds < 90) return `${seconds} sec`;
  if (seconds < 90 * 60) return `${Math.round(seconds / 60)} min`;
  const h = seconds / 3600;
  return `${h < 10 ? h.toFixed(1) : Math.round(h)} h`;
}

function countBy(list: Conversation[], key: (c: Conversation) => string): CountRow[] {
  const m = new Map<string, CountRow>();
  for (const c of list) {
    const label = key(c);
    const row = m.get(label) ?? { label, conversations: 0, passedToYou: 0 };
    row.conversations++;
    if (c.status === "escalated") row.passedToYou++;
    m.set(label, row);
  }
  return [...m.values()].sort((a, b) => b.conversations - a.conversations || a.label.localeCompare(b.label));
}

export function supportOverview(rows: SupportLeadRow[], answered: Record<string, { at: string }>, recentLimit = 30): SupportOverview {
  const list = rows.map((r) => readConversation(r, answered)).filter((c): c is Conversation => c !== null).sort((a, b) => b.lastAt.localeCompare(a.lastAt));
  const n = (s: ConversationStatus) => list.filter((c) => c.status === s).length;
  const resolved = n("resolved");
  const passedToYou = n("escalated");
  const ratedSolved = list.filter((c) => c.rating === "solved").length;
  const ratedNotSolved = list.filter((c) => c.rating === "not_solved").length;
  const replyTimes = list.flatMap((c) => (c.firstReplySeconds === null ? [] : [c.firstReplySeconds]));
  return {
    conversations: list.length, resolved, passedToYou, ignored: n("ignored"),
    waitingOnCustomer: n("needs_info") + n("awaiting_confirmation"),
    waitingOnYou: list.filter((c) => c.waitingOnYou).length,
    selfResolvedPercent: resolved + passedToYou > 0 ? Math.round((resolved / (resolved + passedToYou)) * 100) : null,
    byChannel: countBy(list, (c) => CHANNEL_TEXT[c.channel]),
    byTopic: countBy(list.filter((c) => c.status !== "ignored"), (c) => c.topic ?? "Not classified").slice(0, 10),
    needsYou: list.filter((c) => c.waitingOnYou).sort((a, b) => a.lastAt.localeCompare(b.lastAt)),
    recent: list.slice(0, recentLimit),
    ratedSolved, ratedNotSolved,
    solvedRatingPercent: ratedSolved + ratedNotSolved > 0 ? Math.round((ratedSolved / (ratedSolved + ratedNotSolved)) * 100) : null,
    firstReplyMedianSeconds: percentile(replyTimes, 50), firstReplyP90Seconds: percentile(replyTimes, 90),
    awaitingIncidentFix: list.filter((c) => c.awaitingIncidentFix).length,
    knowledgeGaps: knowledgeGaps(list.flatMap((c) => c.docsGaps)),
    notSolved: list.filter((c) => c.rating === "not_solved").slice(0, 10),
    unusualActivity: [],
    answeredVersion: 0,
  };
}

/** Hours a conversation has been waiting on the founder, from its last message. */
export const waitingHours = (c: Conversation, now: Date) => Math.max(0, Math.floor((now.getTime() - Date.parse(c.lastAt)) / 3_600_000));
export const describeHours = (h: number) => (h < 1 ? "under an hour" : h < 48 ? `${h} hour${h === 1 ? "" : "s"}` : `${Math.floor(h / 24)} days`);

/** The customer's latest words, so the founder sees the ask without opening the conversation. */
export const lastCustomerText = (c: Conversation, max = 220) => {
  const t = [...c.messages].reverse().find((m) => m.from === "customer")?.text.replace(/\s+/g, " ").trim() ?? null;
  return t && t.length > max ? `${t.slice(0, max - 1)}…` : t;
};

export type BriefTone = "act" | "watch" | "calm";
export interface SupportBrief { tone: BriefTone; title: string; detail: string }

/** One sentence at the top of the page: what needs the founder now, or that nothing does. */
export function supportBrief(o: SupportOverview, now: Date): SupportBrief {
  const closed = o.selfResolvedPercent === null ? null : `V19 Support closed ${o.selfResolvedPercent}% of finished conversations on its own in the last 30 days.`;
  if (o.waitingOnYou > 0) {
    const oldest = o.needsYou[0];
    const h = oldest ? waitingHours(oldest, now) : 0;
    const title = `${o.waitingOnYou} ${o.waitingOnYou === 1 ? "conversation is" : "conversations are"} waiting on you`;
    return { tone: "act", title, detail: `${oldest ? `The oldest has waited ${describeHours(h)}${h >= 24 ? ", over a day" : ""}. ` : ""}Reply from your own email, then mark it answered here.` };
  }
  const watch: string[] = [];
  if (o.unusualActivity.length) watch.push(`${o.unusualActivity.length} unusual ${o.unusualActivity.length === 1 ? "pattern" : "patterns"} this week`);
  if (o.ratedNotSolved) watch.push(`${o.ratedNotSolved} ${o.ratedNotSolved === 1 ? "answer" : "answers"} rated not solved`);
  if (o.knowledgeGaps.length) watch.push(`${o.knowledgeGaps.length} ${o.knowledgeGaps.length === 1 ? "doc" : "docs"} worth writing`);
  if (watch.length) return { tone: "watch", title: "Nothing is waiting on you", detail: `Worth a look: ${watch.join(", ")}.${closed ? ` ${closed}` : ""}` };
  return { tone: "calm", title: "Nothing needs you", detail: closed ?? "No finished support conversations in the last 30 days yet." };
}

export interface FlowSegment { key: string; label: string; count: number }
/** Where the last 30 days of conversations ended up, in the order a conversation moves. */
export function supportFlow(o: SupportOverview): FlowSegment[] {
  return [
    { key: "resolved", label: "Answered by V19 Support", count: o.resolved },
    { key: "waiting_customer", label: "Waiting for the customer", count: o.waitingOnCustomer },
    { key: "passed_answered", label: "Passed to you, answered", count: o.passedToYou - o.waitingOnYou },
    { key: "waiting_you", label: "Waiting on you", count: o.waitingOnYou },
  ];
}
