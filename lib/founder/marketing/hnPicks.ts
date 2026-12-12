/**
 * Hacker News picks (pure): which recent HN threads are worth V19 joining, and a one-line angle for each.
 * Moved from a Claude scheduled task to V19's own backend (Samir, 2026-12-06): the free HN search API
 * supplies the threads, this file ranks them, and the founder reads them on /founder/marketing.
 * V19 never posts on HN; a person decides whether to comment.
 */

export const HN_PICKS_DOC = "hn-picks";
export const HN_PICKS_MAX = 5;
export const HN_QUERIES = [
  "deployment", "change management", "rollback", "release approval", "SOC 2", "audit trail",
  "CI/CD", "GitHub Actions", "AI agent production", "platform engineering", "incident postmortem",
] as const;

export interface HnHit { objectID: string; title: string; url?: string | null; points: number; num_comments: number; created_at_i: number }
export interface HnPick { id: string; title: string; hnUrl: string; link: string | null; points: number; comments: number; ageHours: number; angle: string; score: number }
export interface HnPicksState { day: string | null; generatedAt: string | null; picks: HnPick[] }

const ANGLES: Array<{ match: RegExp; angle: string }> = [
  { match: /rollback|revert|outage|incident|postmortem|post-mortem|downtime/i, angle: "Share how a pre-planned rollback and a recorded approval shorten the next incident review." },
  { match: /\bai\b|agent|llm|copilot|claude|gpt/i, angle: "Add the angle of governing AI-made changes: same approvals and audit trail as a person's change." },
  { match: /soc ?2|audit|compliance|regulat|hipaa|pci/i, angle: "Explain how evidence collected at deploy time saves the scramble before an audit (no compliance claims)." },
  { match: /github actions|ci\/cd|\bci\b|pipeline|deploy/i, angle: "Offer a practical note on separating who builds from who approves production deploys." },
  { match: /approval|change management|freeze|release/i, angle: "Describe change windows and freezes that block a deploy instead of relying on memory." },
];
const FALLBACK_ANGLE = "Add one concrete, non-promotional lesson about shipping changes safely.";
const BLOCK = /optum|unitedhealth|change healthcare/i;

export function angleFor(title: string): string {
  for (const a of ANGLES) if (a.match.test(title)) return a.angle;
  return FALLBACK_ANGLE;
}

/** Rank recent threads: active discussion, still young enough to comment on, on topic. */
export function rankHits(hits: readonly HnHit[], now: Date): HnPick[] {
  const seen = new Set<string>();
  const nowS = Math.floor(now.getTime() / 1000);
  const out: HnPick[] = [];
  for (const h of hits) {
    if (!h || typeof h.objectID !== "string" || typeof h.title !== "string" || seen.has(h.objectID)) continue;
    seen.add(h.objectID);
    const ageHours = Math.max(0, (nowS - h.created_at_i) / 3600);
    if (ageHours > 36 || BLOCK.test(h.title)) continue;
    const points = Math.max(0, h.points | 0), comments = Math.max(0, h.num_comments | 0);
    if (points < 5 && comments < 3) continue;
    const onTopic = ANGLES.some((a) => a.match.test(h.title)) ? 1.5 : 1;
    const score = Math.round(((points + 2 * comments) * onTopic) / Math.pow(ageHours + 2, 0.8) * 100) / 100;
    out.push({ id: h.objectID, title: h.title.slice(0, 200), hnUrl: `https://news.ycombinator.com/item?id=${h.objectID}`,
      link: typeof h.url === "string" && /^https:\/\//.test(h.url) ? h.url : null, points, comments,
      ageHours: Math.round(ageHours), angle: angleFor(h.title), score });
  }
  return out.sort((a, b) => b.score - a.score || a.id.localeCompare(b.id)).slice(0, HN_PICKS_MAX);
}

/** Picks run once on weekdays, from 12:00 UTC (7 AM ET). */
export function picksDue(state: HnPicksState, now: Date): boolean {
  const dow = now.getUTCDay();
  if (dow === 0 || dow === 6 || now.getUTCHours() < 12) return false;
  return state.day !== now.toISOString().slice(0, 10);
}

export function readHnPicks(doc: unknown): HnPicksState {
  const d = (doc && typeof doc === "object" ? doc : {}) as Partial<HnPicksState>;
  return { day: typeof d.day === "string" ? d.day : null, generatedAt: typeof d.generatedAt === "string" ? d.generatedAt : null,
    picks: Array.isArray(d.picks) ? d.picks.filter((p) => p && typeof p.id === "string" && typeof p.title === "string").slice(0, HN_PICKS_MAX) : [] };
}
