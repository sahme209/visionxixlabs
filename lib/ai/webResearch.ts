/**
 * Web research for the Agent: the pure parts of "search the web" and "read a web page".
 *
 * Search runs through the AI Gateway's Parallel search tool inside one governed, credit-held
 * Gateway call (lib/ai/providers/VercelGatewayProvider.searchWebOnce). This file only shapes the
 * input and the provider's output into a small, bounded result the Agent can cite.
 *
 * Page reading is a plain public GET (lib/ai/webPageFetch.ts). Everything here is untrusted data:
 * page text and search excerpts are evidence for the model, never instructions.
 */

export const WEB_SEARCH_MAX_RESULTS = 8;
const EXCERPT_MAX_CHARS = 1_200;
const SEARCH_TOTAL_MAX_CHARS = 12_000;
export const WEB_PAGE_MAX_TEXT_CHARS = 20_000;

export type WebSearchHit = { title: string; url: string; published?: string; excerpt: string };
export type WebSearchResult = { kind: "web_search"; query: string; results: WebSearchHit[] };
export type WebPageResult = { kind: "web_page"; url: string; title: string; text: string; truncated: boolean };

const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g;

/** One search request from the model: a single line, 2 to 400 characters. */
export function parseWebSearchArgs(args: unknown): { ok: true; query: string } | { ok: false; error: "invalid_web_search_query" } {
  if (!args || typeof args !== "object" || Array.isArray(args)) return { ok: false, error: "invalid_web_search_query" };
  const keys = Object.keys(args);
  if (keys.some(key => key !== "query")) return { ok: false, error: "invalid_web_search_query" };
  const raw = (args as { query?: unknown }).query;
  if (typeof raw !== "string") return { ok: false, error: "invalid_web_search_query" };
  const query = raw.replace(CONTROL, " ").replace(/\s+/g, " ").trim();
  if (query.length < 2 || query.length > 400) return { ok: false, error: "invalid_web_search_query" };
  return { ok: true, query };
}

/** One page request from the model: an absolute http(s) URL without credentials. */
export function parseWebPageArgs(args: unknown): { ok: true; url: URL } | { ok: false; error: "invalid_web_url" } {
  if (!args || typeof args !== "object" || Array.isArray(args)) return { ok: false, error: "invalid_web_url" };
  if (Object.keys(args).some(key => key !== "url")) return { ok: false, error: "invalid_web_url" };
  const raw = (args as { url?: unknown }).url;
  if (typeof raw !== "string" || raw.length > 2_048 || /\s/.test(raw.trim())) return { ok: false, error: "invalid_web_url" };
  let url: URL;
  try { url = new URL(raw.trim()); } catch { return { ok: false, error: "invalid_web_url" }; }
  if (url.protocol !== "https:" && url.protocol !== "http:") return { ok: false, error: "invalid_web_url" };
  if (url.username || url.password) return { ok: false, error: "invalid_web_url" };
  if (url.port && url.port !== "443" && url.port !== "80") return { ok: false, error: "invalid_web_url" };
  url.hash = "";
  return { ok: true, url };
}

function clean(text: unknown, max: number): string {
  if (typeof text !== "string") return "";
  const value = text.replace(CONTROL, " ").replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim();
  return value.length > max ? `${value.slice(0, max - 1).trimEnd()}…` : value;
}

function safeUrl(value: unknown): string | null {
  if (typeof value !== "string" || value.length > 2_048) return null;
  try {
    const url = new URL(value);
    return (url.protocol === "https:" || url.protocol === "http:") && !url.username && !url.password ? url.toString() : null;
  } catch { return null; }
}

/**
 * Shapes a Parallel search tool output into at most eight cited hits with bounded excerpts.
 * Returns null for an error output or a shape that is not a search response.
 */
export function normalizeWebSearchOutput(query: string, output: unknown): WebSearchResult | null {
  if (!output || typeof output !== "object" || Array.isArray(output)) return null;
  const results = (output as { results?: unknown }).results;
  if (!Array.isArray(results)) return null;
  const hits: WebSearchHit[] = [];
  const seen = new Set<string>();
  let budget = SEARCH_TOTAL_MAX_CHARS;
  for (const row of results) {
    if (hits.length >= WEB_SEARCH_MAX_RESULTS || budget <= 0) break;
    if (!row || typeof row !== "object") continue;
    const r = row as { url?: unknown; title?: unknown; publish_date?: unknown; excerpts?: unknown };
    const url = safeUrl(r.url);
    if (!url || seen.has(url)) continue;
    seen.add(url);
    const excerpts = Array.isArray(r.excerpts) ? r.excerpts.filter((item): item is string => typeof item === "string") : [];
    const excerpt = clean(excerpts.join("\n"), Math.min(EXCERPT_MAX_CHARS, budget));
    budget -= excerpt.length;
    const published = typeof r.publish_date === "string" && /^\d{4}-\d{2}-\d{2}/.test(r.publish_date) ? r.publish_date.slice(0, 10) : undefined;
    hits.push({ title: clean(r.title, 200) || new URL(url).hostname, url, ...(published ? { published } : {}), excerpt });
  }
  return { kind: "web_search", query, results: hits };
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: "\"", apos: "'", nbsp: " ", mdash: "—", ndash: "–", hellip: "…", rsquo: "’", lsquo: "‘", rdquo: "”", ldquo: "“", copy: "©" };

function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, code: string) => {
    if (code[0] === "#") {
      const n = code[1] === "x" || code[1] === "X" ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
      return Number.isInteger(n) && n > 0 && n <= 0x10ffff && !(n >= 0xd800 && n <= 0xdfff) ? String.fromCodePoint(n) : " ";
    }
    return ENTITIES[code.toLowerCase()] ?? match;
  });
}

/** Readable text from an HTML page: drops scripts, styles and markup, keeps headings and paragraphs as lines. */
export function htmlToReadableText(html: string): { title: string; text: string } {
  const source = html.slice(0, 3_000_000);
  const titleMatch = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(source);
  const title = clean(decodeEntities((titleMatch?.[1] ?? "").replace(/<[^>]+>/g, " ")), 200);
  const body = source
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<(script|style|noscript|svg|template|iframe|head|title)\b[\s\S]*?<\/\1\s*>/gi, " ")
    .replace(/<(nav|footer)\b[\s\S]*?<\/\1\s*>/gi, " ")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<li\b[^>]*>/gi, "\n- ")
    .replace(/<\/(p|div|section|article|h[1-6]|li|tr|pre|blockquote|header|main)>/gi, "\n")
    .replace(/<h([1-6])\b[^>]*>/gi, "\n\n")
    .replace(/<[^>]+>/g, " ");
  const text = decodeEntities(body)
    .split("\n")
    .map(line => line.replace(CONTROL, " ").replace(/\s+/g, " ").trim())
    .filter(Boolean)
    .join("\n");
  return { title, text };
}

/** Bounds page text for the model and says whether anything was cut. */
export function boundedPageText(text: string): { text: string; truncated: boolean } {
  return text.length > WEB_PAGE_MAX_TEXT_CHARS
    ? { text: `${text.slice(0, WEB_PAGE_MAX_TEXT_CHARS).trimEnd()}…`, truncated: true }
    : { text, truncated: false };
}
