/**
 * Reach out today (IO): reads the customer rows, then the full profile of only the strongest
 * candidates, and the log of who was already contacted, and builds the queue. Read-only; nothing
 * is sent. Null when the customer read fails.
 */
import "server-only";
import { readCustomers, readWorkspaceProfile } from "./founderWorkspace";
import { readFounderDoc } from "./founderDocs";
import { outreachCandidates, outreachQueue, type OutreachQueue } from "./outreachQueue";
import { fallingUse, risingUse, stoppedAFeature, withStoppedFeatures } from "./customerList";
import { OUTREACH_LOG_DOC, readOutreachLog } from "./outreachLog";
import { outreachOutcomes, type OutreachOutcomes } from "./outreachOutcomes";
import type { WorkspaceProfile } from "./workspaceLookup";
import { readFeaturesByWorkspace } from "./founderFeatureAdoption";
import { leadingFeature, type LeadingFeature } from "./roomToGrow";

export async function readOutreach(now = new Date()): Promise<{ queue: OutreachQueue; version: number; outcomes: OutreachOutcomes; usageFalling: number; usageRising: number; featureStopped: number | null; usageRisingFeature: LeadingFeature | null } | null> {
  // Feature use is optional: when it cannot be read the queue is built without the feature signal.
  const [rows, features] = await Promise.all([readCustomers(now), readFeaturesByWorkspace(now).catch(() => null)]);
  if (!rows) return null;
  const { ids, more } = outreachCandidates(rows, now, undefined, features);
  const [results, doc] = await Promise.all([
    Promise.all(ids.map((id) => readWorkspaceProfile(id, now))),
    // Without the log the queue still shows; nothing is hidden as contacted when it cannot be read.
    readFounderDoc(OUTREACH_LOG_DOC).catch(() => ({ document: null, version: -1 })),
  ]);
  const profiles = results.flatMap((r): WorkspaceProfile[] => (r.kind === "found" ? [r.profile] : []));
  // A profile that could not be read is counted with the rest still to look at, never silently dropped.
  const log = readOutreachLog(doc.document);
  const featured = features ? withStoppedFeatures(rows, features) : null;
  return { queue: outreachQueue(profiles, now, more + (ids.length - profiles.length), log, features), version: doc.version, outcomes: outreachOutcomes(log, rows, now), usageFalling: rows.filter((r) => fallingUse(r, now) !== null).length, usageRising: rows.filter((r) => risingUse(r, now) !== null).length,
    // Unreadable feature use is null (not counted), never zero.
    featureStopped: featured ? featured.filter((r) => stoppedAFeature(r, now)).length : null,
    // The feature the rising paying workspaces lean on; null when feature use was not read or no feature is shared.
    usageRisingFeature: featured ? leadingFeature(featured.filter((r) => risingUse(r, now) !== null)) ?? null : null };
}
