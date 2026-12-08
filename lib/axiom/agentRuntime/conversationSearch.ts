/**
 * Chat history search: a saved chat matches when its title or any message
 * the person or the Agent wrote contains the words. For a match found in a
 * message, a short excerpt around the first hit is shown under the title.
 * Tool results are never searched or shown.
 */
export const SEARCHED_TURN_ROLES = ["user", "assistant"] as const;
export const SEARCH_EXCERPT_RADIUS = 60;

/** A single-line excerpt around the first case-insensitive hit, or null when the text does not contain the query. */
export function searchExcerpt(content: string, query: string, radius = SEARCH_EXCERPT_RADIUS): string | null {
  const needle = query.trim().toLocaleLowerCase();
  if (!needle) return null;
  const flat = content.replace(/```choices[\s\S]*?```/g, " ").replace(/\s+/g, " ").trim();
  const at = flat.toLocaleLowerCase().indexOf(needle);
  if (at < 0) return null;
  const start = Math.max(0, at - radius), end = Math.min(flat.length, at + needle.length + radius);
  return `${start > 0 ? "…" : ""}${flat.slice(start, end).trim()}${end < flat.length ? "…" : ""}`;
}
