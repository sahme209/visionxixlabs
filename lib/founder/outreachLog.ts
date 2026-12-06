/**
 * Who the founder already contacted (pure). After sending a note, the founder marks the account
 * contacted, so it moves out of "Reach out today" for a week. Only the workspace, the action, when
 * and by whom are stored; never the note itself.
 */
import { z } from "zod";

export const OUTREACH_LOG_DOC = "outreach-log";
/** Days a contacted account stays off the to-do list for the same reason. */
export const CONTACTED_QUIET_DAYS = 7;

const entrySchema = z.object({ at: z.string().datetime(), by: z.string().min(1).max(320), action: z.string().min(1).max(40) }).strict();
export const outreachLogSchema = z.object({ contacted: z.record(z.string(), entrySchema) }).strict();
export type OutreachLog = z.infer<typeof outreachLogSchema>;
export type ContactedEntry = z.infer<typeof entrySchema>;

export function readOutreachLog(raw: unknown): OutreachLog {
  const parsed = outreachLogSchema.safeParse(raw);
  return parsed.success ? parsed.data : { contacted: {} };
}

/** Marks a workspace contacted for one action, or clears it. Keeps at most `keep` entries, newest first. */
export function setContacted(log: OutreachLog, organizationId: string, action: string, contacted: boolean, by: string, now: Date, keep = 2_000): OutreachLog {
  const next = { ...log.contacted };
  if (contacted) next[organizationId] = { at: now.toISOString(), by, action };
  else delete next[organizationId];
  const entries = Object.entries(next).sort((a, b) => Date.parse(b[1].at) - Date.parse(a[1].at)).slice(0, keep);
  return { contacted: Object.fromEntries(entries) };
}

/**
 * The entry that still covers this account's current action: same reason, within the quiet days.
 * A new reason (the trial became a failed payment) brings the account straight back.
 */
export function recentContact(log: OutreachLog, organizationId: string, action: string, now: Date): ContactedEntry | null {
  const e = log.contacted[organizationId];
  if (!e || e.action !== action) return null;
  return now.getTime() - Date.parse(e.at) < CONTACTED_QUIET_DAYS * 86_400_000 ? e : null;
}

/**
 * Accounts marked contacted in [from, to). The log keeps the latest note per account, so an account
 * reached again later counts only in the later window.
 */
export function contactedBetween(log: OutreachLog, from: Date, to: Date): number {
  return Object.values(log.contacted).filter((e) => { const t = Date.parse(e.at); return t >= from.getTime() && t < to.getTime(); }).length;
}
