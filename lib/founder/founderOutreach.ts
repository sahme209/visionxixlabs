/**
 * Reach out today (IO): reads the customer rows, then the full profile of only the strongest
 * candidates, and builds the queue. Read-only; nothing is sent. Null when the customer read fails.
 */
import "server-only";
import { readCustomers, readWorkspaceProfile } from "./founderWorkspace";
import { outreachCandidates, outreachQueue, type OutreachQueue } from "./outreachQueue";
import type { WorkspaceProfile } from "./workspaceLookup";

export async function readOutreach(now = new Date()): Promise<OutreachQueue | null> {
  const rows = await readCustomers(now);
  if (!rows) return null;
  const { ids, more } = outreachCandidates(rows, now);
  const results = await Promise.all(ids.map((id) => readWorkspaceProfile(id, now)));
  const profiles = results.flatMap((r): WorkspaceProfile[] => (r.kind === "found" ? [r.profile] : []));
  // A profile that could not be read is counted with the rest still to look at, never silently dropped.
  return outreachQueue(profiles, now, more + (ids.length - profiles.length));
}
