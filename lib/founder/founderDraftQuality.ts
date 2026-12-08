/**
 * Reads how V19 AI's hand-off drafts fared, for the founder console. Read-only. A failed read
 * returns null so the page says so instead of showing an empty, wrong picture.
 */
import "server-only";
import { prisma } from "@/lib/db";
import { draftQuality, readQualityEvent, readStoredPairs, wordDiff, type DiffPart, type DraftQuality, type EditStats, type StoredPair } from "./draftQuality";
import { SUPPORT_SOURCES } from "./supportOverview";

const DAY = 86_400_000;
const ACTIONS = ["support_handoff_drafted", "support_handoff_reply_sent"];
const MAX_EVENTS = 5_000;

export interface RecentSend { leadId: string | null; sentAt: string; stats: EditStats | null; diff: DiffPart[] | null }
export interface DraftQualityData { quality: DraftQuality; recent: RecentSend[]; capped: boolean; pairs: number }

const payloadSupport = (p: unknown) => (p && typeof p === "object" ? (p as Record<string, unknown>).support : null);

/** The last 12 weeks of drafts and sends, and the ten latest sends with their word-level diff. */
export async function readDraftQuality(now = new Date()): Promise<DraftQualityData | null> {
  try {
    const rows = await prisma.auditLog.findMany({
      where: { action: { in: ACTIONS }, createdAt: { gte: new Date(now.getTime() - 12 * 7 * DAY) } },
      orderBy: { createdAt: "desc" }, take: MAX_EVENTS,
      select: { action: true, createdAt: true, leadId: true, metadata: true },
    });
    const events = rows.flatMap((r) => { const e = readQualityEvent({ ...r, createdAt: r.createdAt.toISOString() }); return e ? [e] : []; });
    const sends = events.filter((e): e is Extract<typeof e, { kind: "sent" }> => e.kind === "sent").slice(0, 10);
    const ids = [...new Set(sends.flatMap((s) => (s.leadId ? [s.leadId] : [])))];
    const leads = ids.length ? await prisma.lead.findMany({ where: { id: { in: ids } }, select: { id: true, fullPayload: true } }) : [];
    const pairsByLead = new Map(leads.map((l) => [l.id, readStoredPairs(payloadSupport(l.fullPayload))]));
    const recent = sends.map((s) => {
      // The pair sent closest to (and not after) this audit record is the one it measured.
      const pair = (s.leadId ? pairsByLead.get(s.leadId) ?? [] : []).filter((p) => p.sentAt <= s.at).at(-1) ?? null;
      return { leadId: s.leadId, sentAt: s.at, stats: s.stats, diff: pair && s.stats ? wordDiff(pair.draft, pair.sent) : null };
    });
    return { quality: draftQuality(events, now), recent, capped: rows.length === MAX_EVENTS, pairs: [...pairsByLead.values()].reduce((n, p) => n + p.length, 0) };
  } catch {
    return null;
  }
}

/** Every stored draft→sent pair on support conversations active in the last year. */
export async function readTrainingPairs(now = new Date()): Promise<StoredPair[] | null> {
  try {
    const rows = await prisma.lead.findMany({
      where: { source: { in: Object.keys(SUPPORT_SOURCES) }, updatedAt: { gte: new Date(now.getTime() - 365 * DAY) } },
      orderBy: { updatedAt: "desc" }, take: 2_000, select: { fullPayload: true },
    });
    return rows.flatMap((r) => readStoredPairs(payloadSupport(r.fullPayload)));
  } catch {
    return null;
  }
}
