/**
 * The founder's own notes and tags on each customer account (pure), like a CRM's account notes:
 * "Talked to their CTO, renewal in March", tagged "design-partner". Kept in one founder document
 * (`account-notes`, every save kept as a revision) and shown on the workspace page and the customer
 * list. For the founder only; never shown to the customer and never sent anywhere.
 */
import { z } from "zod";

export const ACCOUNT_NOTES_DOC = "account-notes";
export const NOTE_MAX = 1_000;
export const NOTES_PER_ACCOUNT = 50;
export const TAGS_PER_ACCOUNT = 8;
export const TAG_RE = /^[a-z0-9][a-z0-9-]{0,23}$/;

const noteSchema = z.object({ id: z.string().regex(/^n[0-9a-z]{6,24}$/), at: z.string().datetime(), by: z.string().min(1).max(320), text: z.string().min(1).max(NOTE_MAX) }).strict();
const accountSchema = z.object({ tags: z.array(z.string().regex(TAG_RE)).max(TAGS_PER_ACCOUNT), notes: z.array(noteSchema).max(NOTES_PER_ACCOUNT) }).strict();
export const accountNotesSchema = z.object({ accounts: z.record(z.string(), accountSchema) }).strict();
export type AccountNotes = z.infer<typeof accountNotesSchema>;
export type AccountNote = z.infer<typeof noteSchema>;
export type AccountEntry = z.infer<typeof accountSchema>;

export const EMPTY_ACCOUNT: AccountEntry = { tags: [], notes: [] };

/** No document yet is empty; a document that doesn't read is null, so a save can't wipe it. */
export function readAccountNotes(raw: unknown): AccountNotes | null {
  if (raw === null || raw === undefined) return { accounts: {} };
  const parsed = accountNotesSchema.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

/** Lower-case words joined by hyphens; anything else is refused rather than guessed at. */
export function normalizeTag(raw: string): string | null {
  const t = raw.trim().toLowerCase().replace(/\s+/g, "-");
  return TAG_RE.test(t) ? t : null;
}

export type NotesChange =
  | { op: "add_note"; text: string; id: string }
  | { op: "delete_note"; noteId: string }
  | { op: "set_tags"; tags: string[] };

export type NotesRefusal = "notes_unreadable" | "note_empty" | "note_too_long" | "note_not_found" | "tag_invalid" | "too_many_tags";

/** Applies one change to one account; newest note first, an account with nothing left is removed. */
export function applyNotesChange(doc: AccountNotes, organizationId: string, change: NotesChange, by: string, now: Date): AccountNotes | NotesRefusal {
  const cur = doc.accounts[organizationId] ?? EMPTY_ACCOUNT;
  let next: AccountEntry;
  if (change.op === "add_note") {
    const text = change.text.trim();
    if (!text) return "note_empty";
    if (text.length > NOTE_MAX) return "note_too_long";
    next = { ...cur, notes: [{ id: change.id, at: now.toISOString(), by, text }, ...cur.notes].slice(0, NOTES_PER_ACCOUNT) };
  } else if (change.op === "delete_note") {
    if (!cur.notes.some((n) => n.id === change.noteId)) return "note_not_found";
    next = { ...cur, notes: cur.notes.filter((n) => n.id !== change.noteId) };
  } else {
    const tags: string[] = [];
    for (const raw of change.tags) {
      const t = normalizeTag(raw);
      if (!t) return "tag_invalid";
      if (!tags.includes(t)) tags.push(t);
    }
    if (tags.length > TAGS_PER_ACCOUNT) return "too_many_tags";
    next = { ...cur, tags };
  }
  const accounts = { ...doc.accounts };
  if (next.notes.length === 0 && next.tags.length === 0) delete accounts[organizationId];
  else accounts[organizationId] = next;
  return { accounts };
}

/** Every tag in use with how many accounts carry it, most used first. */
export function tagCounts(doc: AccountNotes): Array<{ tag: string; accounts: number }> {
  const counts = new Map<string, number>();
  for (const a of Object.values(doc.accounts)) for (const t of a.tags) counts.set(t, (counts.get(t) ?? 0) + 1);
  return [...counts].map(([tag, accounts]) => ({ tag, accounts })).sort((a, b) => b.accounts - a.accounts || a.tag.localeCompare(b.tag));
}
