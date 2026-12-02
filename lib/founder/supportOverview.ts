/**
 * How V19 Support (the AI support agent) is doing, for the founder (pure). Read-only: the agent
 * itself lives in lib/supportAgent; this only reads the conversations it stored on Lead rows and
 * the answered marks from Run the business, and turns them into counts and transcripts.
 */
import { isSupportIntent, type SupportChannel, type SupportIntent } from "@/lib/supportAgent/kernel";
import { ESCALATION_LABEL, type EscalationReason } from "@/lib/supportAgent/policy";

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
  return {
    id: row.id, name: row.name, email: row.email, channel, createdAt: row.createdAt,
    lastAt: messages.at(-1)?.at ?? row.updatedAt,
    status, topic: topicText(p.intent), escalation: status === "escalated" ? escalationText(p.escalation) : null,
    lastActions: (Array.isArray(p.lastActions) ? p.lastActions : []).filter((a): a is string => typeof a === "string").slice(0, 10).map((a) => a.slice(0, 300)),
    messages, customerMessages: messages.filter((m) => m.from === "customer").length, replies: messages.filter((m) => m.from === "v19_support").length,
    aiReworded: Number(p.aiReworded) || 0,
    waitingOnYou: status === "escalated" && !answeredAt, answeredAt,
  };
}

export interface CountRow { label: string; conversations: number; passedToYou: number }
export interface SupportOverview {
  conversations: number; resolved: number; waitingOnCustomer: number; passedToYou: number; waitingOnYou: number; ignored: number;
  /** Share of finished conversations (answered or passed to you) V19 Support closed itself; null with none. */
  selfResolvedPercent: number | null;
  byChannel: CountRow[]; byTopic: CountRow[];
  needsYou: Conversation[]; recent: Conversation[];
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
  return {
    conversations: list.length, resolved, passedToYou, ignored: n("ignored"),
    waitingOnCustomer: n("needs_info") + n("awaiting_confirmation"),
    waitingOnYou: list.filter((c) => c.waitingOnYou).length,
    selfResolvedPercent: resolved + passedToYou > 0 ? Math.round((resolved / (resolved + passedToYou)) * 100) : null,
    byChannel: countBy(list, (c) => CHANNEL_TEXT[c.channel]),
    byTopic: countBy(list.filter((c) => c.status !== "ignored"), (c) => c.topic ?? "Not classified").slice(0, 10),
    needsYou: list.filter((c) => c.waitingOnYou).sort((a, b) => a.lastAt.localeCompare(b.lastAt)),
    recent: list.slice(0, recentLimit),
  };
}
