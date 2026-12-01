/**
 * Contact requests waiting for an answer (pure). Leads come from the website, the cockpit and the
 * desktop app; the founder marks each one answered after replying from their own email. Only the
 * fact that it was answered, when and by whom is stored.
 */
import { z } from "zod";

export interface LeadRow { id: string; name: string | null; email: string; company: string | null; message: string | null; source: string; createdAt: string }
export interface LeadFollowUp extends LeadRow { answered: { at: string; by: string } | null; waitingHours: number }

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
  const rows = leads.map((l) => ({ ...l, answered: state.answered[l.id] ?? null, waitingHours: Math.max(0, Math.floor((now.getTime() - Date.parse(l.createdAt)) / 3_600_000)) }));
  const waiting = rows.filter((r) => !r.answered).sort((a, b) => b.waitingHours - a.waitingHours);
  const done = rows.filter((r) => r.answered).sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
  return [...waiting, ...done];
}

/** Reads the optional company and message a lead form saved, trimmed for display. */
export function leadDetails(payload: unknown): { company: string | null; message: string | null } {
  const form = payload && typeof payload === "object" ? (payload as { form?: unknown }).form : null;
  const f = form && typeof form === "object" ? (form as Record<string, unknown>) : {};
  const str = (v: unknown, max: number) => (typeof v === "string" && v.trim() ? v.trim().replace(/\s+/g, " ").slice(0, max) : null);
  return { company: str(f.company, 120), message: str(f.message, 400) };
}

export const describeWait = (hours: number) => (hours < 1 ? "Under an hour" : hours < 48 ? `${hours} hour${hours === 1 ? "" : "s"}` : `${Math.floor(hours / 24)} days`);
