/**
 * First-touch signup attribution. Pure: no I/O.
 *
 * With the visitor's measurement consent, the browser remembers how they first
 * reached the site (campaign tags, a `ref` code or the referring site's host)
 * in one first-party cookie. Account creation reads it once and records the
 * channel, so the founder console can show which channels bring sign-ups.
 * Only hosts and short tags are kept: never full referrer URLs, query strings,
 * IP addresses or anything that identifies a person.
 */

export const FIRST_TOUCH_COOKIE = "v19_first_touch";
export const FIRST_TOUCH_MAX_AGE_SECONDS = 90 * 24 * 60 * 60;
export const SIGNUP_SOURCE_AUDIT_ACTION = "signup.source";

export type SignupChannel =
  | "search"
  | "hacker_news"
  | "product_hunt"
  | "reddit"
  | "github"
  | "social"
  | "ai_assistant"
  | "comparison_page"
  | "referral"
  | "campaign"
  | "other_site"
  | "direct";

export interface FirstTouch {
  /** utm_source, the ref code, or the referring host. */
  source: string;
  medium: string | null;
  campaign: string | null;
  /** Path of the first page seen, without its query string. */
  landing: string;
  channel: SignupChannel;
  /** ISO date (day precision). */
  at: string;
}

const TAG = /^[a-z0-9][a-z0-9._-]{0,63}$/;

function tag(value: string | null | undefined): string | null {
  if (!value) return null;
  const v = value.trim().toLowerCase();
  return TAG.test(v) ? v : null;
}

function path(value: string): string {
  const p = value.split(/[?#]/)[0] || "/";
  return /^\/[A-Za-z0-9/._-]{0,119}$/.test(p) ? p : "/";
}

const SEARCH = /(^|\.)(google|bing|duckduckgo|yahoo|ecosia|brave|baidu|yandex|kagi|startpage)\./;
const SOCIAL = /(^|\.)(x\.com|twitter\.com|t\.co|linkedin\.com|lnkd\.in|facebook\.com|mastodon\.social|bsky\.app|youtube\.com)$/;
const AI = /(^|\.)(chatgpt\.com|openai\.com|perplexity\.ai|claude\.ai|gemini\.google\.com|copilot\.microsoft\.com|phind\.com)$/;

/** Groups a source into one reporting channel. */
export function classifyChannel(source: string, medium: string | null, landing: string, viaRefCode: boolean): SignupChannel {
  if (viaRefCode) return "referral";
  const s = source.toLowerCase();
  if (s === "hn" || s === "hackernews" || /(^|\.)news\.ycombinator\.com$/.test(s)) return "hacker_news";
  if (s === "producthunt" || s === "product_hunt" || /(^|\.)producthunt\.com$/.test(s)) return "product_hunt";
  if (s === "reddit" || /(^|\.)reddit\.com$/.test(s)) return "reddit";
  if (s === "github" || /(^|\.)github\.com$/.test(s)) return "github";
  if (AI.test(s) || s === "chatgpt" || s === "perplexity") return "ai_assistant";
  if (SEARCH.test(s) || medium === "organic" || medium === "cpc") return "search";
  if (SOCIAL.test(s) || ["x", "twitter", "linkedin", "youtube", "bluesky", "mastodon"].includes(s)) return "social";
  if (landing.startsWith("/compare") || landing === "/switch") return s === "direct" ? "comparison_page" : "other_site";
  if (medium || s !== "direct" && !s.includes(".")) return "campaign";
  if (s === "direct") return "direct";
  return "other_site";
}

/**
 * Reads the first touch from a landing URL and the document referrer.
 * Same-site referrers count as direct. Returns null for an unparseable URL.
 */
export function readFirstTouch(landingUrl: string, referrer: string, now: Date): FirstTouch | null {
  let url: URL;
  try { url = new URL(landingUrl); } catch { return null; }
  const params = url.searchParams;
  const ref = tag(params.get("ref"));
  const utmSource = tag(params.get("utm_source"));
  let refHost: string | null = null;
  if (referrer) {
    try {
      const r = new URL(referrer);
      if ((r.protocol === "https:" || r.protocol === "http:") && r.hostname !== url.hostname) refHost = r.hostname.replace(/^www\./, "").toLowerCase();
    } catch { /* ignore a malformed referrer */ }
  }
  const source = ref ?? utmSource ?? (refHost && tag(refHost)) ?? "direct";
  const medium = ref ? "referral" : tag(params.get("utm_medium"));
  const landing = path(url.pathname);
  return {
    source,
    medium,
    campaign: tag(params.get("utm_campaign")),
    landing,
    channel: classifyChannel(source, ref ? null : medium, landing, ref !== null),
    at: now.toISOString().slice(0, 10),
  };
}

export function encodeFirstTouch(t: FirstTouch): string {
  return encodeURIComponent(JSON.stringify([t.source, t.medium, t.campaign, t.landing, t.channel, t.at]));
}

const CHANNELS: ReadonlySet<string> = new Set<SignupChannel>(["search", "hacker_news", "product_hunt", "reddit", "github", "social", "ai_assistant", "comparison_page", "referral", "campaign", "other_site", "direct"]);

/** Strictly decodes a cookie value; anything unexpected is rejected. */
export function decodeFirstTouch(raw: string | null | undefined): FirstTouch | null {
  if (!raw || raw.length > 600) return null;
  try {
    const v: unknown = JSON.parse(decodeURIComponent(raw));
    if (!Array.isArray(v) || v.length !== 6) return null;
    const [source, medium, campaign, landing, channel, at] = v;
    if (typeof source !== "string" || tag(source) !== source) return null;
    if (medium !== null && (typeof medium !== "string" || tag(medium) !== medium)) return null;
    if (campaign !== null && (typeof campaign !== "string" || tag(campaign) !== campaign)) return null;
    if (typeof landing !== "string" || path(landing) !== landing) return null;
    if (typeof channel !== "string" || !CHANNELS.has(channel)) return null;
    if (typeof at !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(at)) return null;
    return { source, medium, campaign, landing, channel: channel as SignupChannel, at };
  } catch {
    return null;
  }
}

/** A recorded channel value if it is one V19 knows, else null. */
export function decodeChannel(v: unknown): SignupChannel | null {
  return typeof v === "string" && CHANNELS.has(v) ? (v as SignupChannel) : null;
}

export const CHANNEL_LABEL: Record<SignupChannel, string> = {
  search: "Search",
  hacker_news: "Hacker News",
  product_hunt: "Product Hunt",
  reddit: "Reddit",
  github: "GitHub",
  social: "Social",
  ai_assistant: "AI assistants",
  comparison_page: "Comparison pages",
  referral: "Referral codes",
  campaign: "Campaigns",
  other_site: "Other sites",
  direct: "Direct or unknown",
};

/** Counts recorded sign-up channels, most first. Unrecognized rows are skipped. */
export function countChannels(rows: ReadonlyArray<{ channel: unknown }>): Array<{ channel: SignupChannel; label: string; count: number }> {
  const counts = new Map<SignupChannel, number>();
  for (const r of rows) if (typeof r.channel === "string" && CHANNELS.has(r.channel)) counts.set(r.channel as SignupChannel, (counts.get(r.channel as SignupChannel) ?? 0) + 1);
  return [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([channel, count]) => ({ channel, label: CHANNEL_LABEL[channel], count }));
}
