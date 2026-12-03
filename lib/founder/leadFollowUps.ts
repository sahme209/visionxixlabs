/**
 * Contact requests waiting for an answer (pure). Leads come from the website, the cockpit and the
 * desktop app; the founder marks each one answered after replying from their own email. Only the
 * fact that it was answered, when and by whom is stored.
 */
import { z } from "zod";

export interface LeadRow { id: string; name: string | null; email: string; company: string | null; message: string | null; source: string; createdAt: string; support?: LeadSupportState | null }
export interface LeadFollowUp extends LeadRow { answered: { at: string; by: string } | null; waitingHours: number }

/** What V19 Support (the AI support agent) did with a request. Escalated ones wait for the founder. */
export interface LeadSupportState { status: string; escalation: string | null; at: string | null }
export const V19_SUPPORT_ACTOR = "V19 Support (AI)";

export function leadSupportState(payload: unknown): LeadSupportState | null {
  const s = payload && typeof payload === "object" ? (payload as { support?: unknown }).support : null;
  if (!s || typeof s !== "object") return null;
  const r = s as { status?: unknown; escalation?: unknown; messages?: unknown };
  if (typeof r.status !== "string" || r.status === "new") return null;
  const msgs = Array.isArray(r.messages) ? r.messages : [];
  const last = msgs.length ? (msgs[msgs.length - 1] as { at?: unknown }) : null;
  return { status: r.status, escalation: typeof r.escalation === "string" ? r.escalation : null, at: typeof last?.at === "string" ? last.at : null };
}

const answeredSchema = z.object({ at: z.string().datetime(), by: z.string().min(1).max(320) }).strict();
export const followUpStateSchema = z.object({ answered: z.record(z.string(), answeredSchema) }).strict();
export type FollowUpState = z.infer<typeof followUpStateSchema>;

export function readFollowUpState(raw: unknown): FollowUpState {
  const parsed = followUpStateSchema.safeParse(raw);
  return parsed.success ? parsed.data : { answered: {} };
}

/** Marks a lead answered or waiting again. Keeps at most `keep` answered entries, newest first. */
export function setAnswered(state: FollowUpState, leadId: string, answered: boolean, by: string, now: Date, keep = 2_000): FollowUpState {
  const next = { ...state.answered };
  if (answered) next[leadId] = { at: now.toISOString(), by };
  else delete next[leadId];
  const entries = Object.entries(next).sort((a, b) => Date.parse(b[1].at) - Date.parse(a[1].at)).slice(0, keep);
  return { answered: Object.fromEntries(entries) };
}

/** Waiting leads first, oldest wait on top; answered ones after, newest first. */
export function followUps(leads: LeadRow[], state: FollowUpState, now: Date): LeadFollowUp[] {
  const rows = leads.map((l) => ({ ...l, answered: state.answered[l.id] ?? handledBySupport(l.support),  waitingHours: Math.max(0, Math.floor((now.getTime() - Date.parse(l.createdAt)) / 3_600_000)) }));
  const waiting = rows.filter((r) => !r.answered).sort((a, b) => b.waitingHours - a.waitingHours);
  const done = rows.filter((r) => r.answered).sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
  return [...waiting, ...done];
}

/** V19 Support answered it itself (anything but an escalation) — nothing for the founder to do. */
function handledBySupport(s: LeadSupportState | null | undefined): { at: string; by: string } | null {
  if (!s || s.status === "escalated") return null;
  return { at: s.at ?? new Date(0).toISOString(), by: V19_SUPPORT_ACTOR };
}

/** Reads the optional company and message a lead form saved, trimmed for display. */
export function leadDetails(payload: unknown): { company: string | null; message: string | null } {
  const form = payload && typeof payload === "object" ? (payload as { form?: unknown }).form : null;
  const top = payload && typeof payload === "object" ? (payload as Record<string, unknown>) : {};
  const f = form && typeof form === "object" ? (form as Record<string, unknown>) : { company: top.company === "Not provided" ? undefined : top.company, message: top.message };
  const str = (v: unknown, max: number) => (typeof v === "string" && v.trim() ? v.trim().replace(/\s+/g, " ").slice(0, max) : null);
  return { company: str(f.company, 120), message: str(f.message, 400) };
}

export const describeWait = (hours: number) => (hours < 1 ? "Under an hour" : hours < 48 ? `${hours} hour${hours === 1 ? "" : "s"}` : `${Math.floor(hours / 24)} days`);
