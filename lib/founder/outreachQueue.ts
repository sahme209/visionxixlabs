/**
 * Reach out today (pure): across every workspace, the accounts where a personal step from the founder
 * is the next best action, most urgent first, each with the same action and draft its workspace page
 * shows. Two steps so the IO stays small: pick a short list of candidates from the customer rows, then
 * read only those workspaces' full profiles and ask each one for its next best action.
 */
import type { CustomerRow } from "./customerList";
import { daysQuiet, fallingUse, isGoneQuiet, QUIET_DAYS } from "./customerList";
import type { WorkspaceProfile } from "./workspaceLookup";
import { nextBestAction, stoppedFeature, type NextAction } from "./accountInsights";
import type { WorkspaceFeatures } from "./featureAdoption";
import { recentContact, type ContactedEntry, type OutreachLog } from "./outreachLog";

const DAY = 86_400_000;
export const OUTREACH_LIMIT = 12;

/** Why a workspace is worth a look, strongest signal only. Higher weighs more. `features` is each workspace's own feature use, when read. */
export function outreachWeight(r: CustomerRow, now: Date, features?: WorkspaceFeatures | null): number {
  const quiet = daysQuiet(r, now);
  const ageDays = (now.getTime() - Date.parse(r.createdAt)) / DAY;
  let w = 0;
  if (r.planStatus === "past_due") w = 100;
  else if (r.band === "at_risk") w = 80;
  else if (isGoneQuiet(r, now)) w = 75;
  else if (fallingUse(r, now)) w = 70;
  else if (r.paying && stoppedFeature(features)) w = 65;
  else if (r.planStatus === "trialing") w = 60;
  else if (r.band === "watch") w = 40;
  else if (!r.paying && r.deployments30 === 0 && r.lastActiveAt === null && ageDays <= 30) w = 30;
  else if (!r.paying && quiet !== null && quiet >= QUIET_DAYS) w = 20;
  if (w === 0) return 0;
  // Within the same signal, the account worth more money comes first.
  return w + Math.min(9, r.paid12mCents / 100_000);
}

/** The workspaces whose profiles are worth reading, strongest first, at most `limit`. */
export function outreachCandidates(rows: CustomerRow[], now: Date, limit = OUTREACH_LIMIT, features?: Map<string, WorkspaceFeatures> | null): { ids: string[]; more: number } {
  const scored = rows.map((r) => ({ id: r.organizationId, w: outreachWeight(r, now, features?.get(r.organizationId)) })).filter((x) => x.w > 0).sort((a, b) => b.w - a.w || a.id.localeCompare(b.id));
  return { ids: scored.slice(0, limit).map((x) => x.id), more: Math.max(0, scored.length - limit) };
}

export interface OutreachItem { organizationId: string; paid12mCents: number; paying: boolean; action: NextAction; contacted: ContactedEntry | null }
/** `items` still need a step; `contacted` were reached this week for the same reason, newest first. */
export interface OutreachQueue { items: OutreachItem[]; contacted: OutreachItem[]; urgent: number; drafts: number; more: number; asOf: string }

const TONE_RANK: Record<NextAction["tone"], number> = { urgent: 0, opportunity: 1, steady: 2 };

/**
 * One queue from the candidates' profiles, kept in candidate order within each tone. With `features`
 * the actions match the workspace page's, including "stopped using a feature". A healthy
 * account asking for a reference is left out: that is not a today job. So is any action with
 * nowhere to act.
 */
export function outreachQueue(profiles: WorkspaceProfile[], now: Date, more = 0, log: OutreachLog = { contacted: {} }, features?: Map<string, WorkspaceFeatures> | null): OutreachQueue {
  const all = profiles
    .map((p, i) => {
      const action = nextBestAction(p, now, features?.get(p.organizationId));
      return { i, item: { organizationId: p.organizationId, paid12mCents: p.paid12mCents, paying: p.health.paying, action, contacted: recentContact(log, p.organizationId, action.id, now) } };
    })
    .filter(({ item }) => item.action.tone !== "steady" && item.action.href !== null)
    .sort((a, b) => TONE_RANK[a.item.action.tone] - TONE_RANK[b.item.action.tone] || a.i - b.i)
    .map(({ item }) => item);
  const items = all.filter((x) => !x.contacted);
  const contacted = all.filter((x) => x.contacted).sort((a, b) => Date.parse(b.contacted!.at) - Date.parse(a.contacted!.at));
  return { items, contacted, urgent: items.filter((x) => x.action.tone === "urgent").length, drafts: items.filter((x) => x.action.draft).length, more, asOf: now.toISOString() };
}
