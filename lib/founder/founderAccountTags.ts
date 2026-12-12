import "server-only";
import { readFounderDoc } from "@/lib/founder/founderDocs";
import { ACCOUNT_NOTES_DOC, readAccountNotes, type AccountNotes } from "@/lib/founder/accountNotes";

/** The founder's account notes, or null when they could not be read (never treated as "no tags"). */
export async function readAccountTags(): Promise<AccountNotes | null> {
  try { return readAccountNotes((await readFounderDoc(ACCOUNT_NOTES_DOC)).document); } catch { return null; }
}
