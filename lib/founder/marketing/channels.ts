/**
 * Marketing autopilot channels (pure). Each channel posts through its official API, never by
 * driving a browser. The limits here are the ones V19 enforces before anything is sent.
 */

export const CHANNEL_IDS = ["linkedin", "x", "instagram", "devto"] as const;
export type ChannelId = (typeof CHANNEL_IDS)[number];

export interface ChannelInfo {
  id: ChannelId;
  label: string;
  /** Longest text V19 will send (the platform limit or lower). */
  maxChars: number;
  maxHashtags: number;
  /** Instagram cannot post without an image. */
  needsImage: boolean;
  /** Whether the post may carry a link. X charges about 13 times more for a post with a link. */
  allowsLink: boolean;
  /** DEV takes a full article, the others a short post. */
  kind: "post" | "article";
  /** What it costs V19 per post, in US cents. */
  costCentsPerPost: number;
  /** One line for the founder console about how this channel connects. */
  connectHint: string;
}

export const CHANNELS: Record<ChannelId, ChannelInfo> = {
  linkedin: {
    id: "linkedin", label: "LinkedIn page", maxChars: 2_800, maxHashtags: 4, needsImage: false, allowsLink: true, kind: "post", costCentsPerPost: 0,
    connectHint: "Needs the LinkedIn developer app that has the Community Management API (free). Add https://visionxixlabs.com/api/founder/marketing/oauth/linkedin/callback as a redirect URL, save its client ID, secret and the page's organization URN here, then press Connect. Tokens last 60 days; press Reconnect when the page says so.",
  },
  x: {
    id: "x", label: "X", maxChars: 270, maxHashtags: 2, needsImage: false, allowsLink: false, kind: "post", costCentsPerPost: 1.5,
    connectHint: "Needs an X developer app (console.x.com) set to Read and write, type Web app, with callback https://visionxixlabs.com/api/founder/marketing/oauth/x/callback and prepaid credits (about 1.5 cents per text post). Save its OAuth 2.0 client ID and secret here, then press Connect while signed in as @v19changesafety. The sign-in renews itself.",
  },
  instagram: {
    id: "instagram", label: "Instagram", maxChars: 2_000, maxHashtags: 4, needsImage: true, allowsLink: false, kind: "post", costCentsPerPost: 0,
    connectHint: "Needs a Meta developer app with Instagram API with Instagram Login (free for your own account), then a long-lived access token and the Instagram user id.",
  },
  devto: {
    id: "devto", label: "DEV articles", maxChars: 60_000, maxHashtags: 4, needsImage: false, allowsLink: true, kind: "article", costCentsPerPost: 0,
    connectHint: "Needs a DEV API key from dev.to Settings → Extensions (free).",
  },
};

/** Samir's cap for X spend, approved 2026-12-06: text posts only, at most $2 a month. */
export const X_MONTHLY_CAP_CENTS = 200;

export function isChannelId(v: unknown): v is ChannelId {
  return typeof v === "string" && (CHANNEL_IDS as readonly string[]).includes(v);
}

/** Posts on X already sent this calendar month (UTC) would cost this much; a new post must stay under the cap. */
export function xSpendAllows(postsThisMonth: number): boolean {
  return (postsThisMonth + 1) * CHANNELS.x.costCentsPerPost <= X_MONTHLY_CAP_CENTS;
}
