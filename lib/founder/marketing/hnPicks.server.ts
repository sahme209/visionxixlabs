import { readFounderDoc, saveFounderDoc } from "@/lib/founder/founderDocs";
import { HN_PICKS_DOC, HN_QUERIES, picksDue, rankHits, readHnPicks, type HnHit, type HnPicksState } from "./hnPicks";
import { audit, MARKETING_ACTOR } from "./marketingRun.server";

/** Fetches recent HN stories from the free Algolia search API, ranks them and saves today's picks. Once per weekday. */
export async function runHnPicks(now = new Date(), fetcher: typeof fetch = fetch): Promise<{ ran: boolean; picks: number }> {
  const doc = await readFounderDoc(HN_PICKS_DOC);
  if (!picksDue(readHnPicks(doc.document), now)) return { ran: false, picks: 0 };
  const since = Math.floor(now.getTime() / 1000) - 36 * 3600;
  const hits: HnHit[] = [];
  let failures = 0;
  for (const q of HN_QUERIES) {
    try {
      const url = `https://hn.algolia.com/api/v1/search_by_date?tags=story&hitsPerPage=30&query=${encodeURIComponent(q)}&numericFilters=created_at_i>${since}`;
      const res = await fetcher(url, { signal: AbortSignal.timeout(8000) });
      if (!res.ok) { failures++; continue; }
      const body = (await res.json()) as { hits?: HnHit[] };
      if (Array.isArray(body.hits)) hits.push(...body.hits);
    } catch { failures++; }
  }
  if (failures === HN_QUERIES.length) { await audit("marketing.hn_picks_failed", { queries: failures }); return { ran: false, picks: 0 }; }
  const picks = rankHits(hits, now);
  const next: HnPicksState = { day: now.toISOString().slice(0, 10), generatedAt: now.toISOString(), picks };
  const saved = await saveFounderDoc(HN_PICKS_DOC, doc.version, MARKETING_ACTOR, `HN picks: ${picks.length}`, () => next);
  if (saved) await audit("marketing.hn_picks_ready", { picks: picks.length, failedQueries: failures });
  return { ran: !!saved, picks: picks.length };
}
