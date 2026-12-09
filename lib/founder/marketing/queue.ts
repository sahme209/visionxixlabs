/**
 * Marketing autopilot queue (pure). The state lives in one founder document. Each run:
 *  1. drafts every connected channel's post for each slot in the next 36 hours, so the founder
 *     can read, edit or skip it before it goes out;
 *  2. picks the posts that are due now: approved ones, and in "auto" mode clean drafts;
 *  3. lets missed posts lapse instead of posting late.
 * A post is marked "publishing" and saved before it is sent, and a send whose outcome is unknown is
 * never retried, so a post can go out at most once.
 */
import { CHANNEL_IDS, CHANNELS, isChannelId, xSpendAllows, type ChannelId } from "./channels";
import { channelFits, composeTemplate } from "./compose";
import { checkPost } from "./honesty";
import { dayOfWeek, slotsBetween, type SlotRule } from "./schedule";
import { ARTICLE_TOPICS, pickTopic, shortPostPool, topicFacts, type Topic } from "./topics";

export const MARKETING_DOC = "marketing-autopilot";
export const MAX_ITEMS = 150;
/** A post more than this late is skipped rather than posted late. */
export const LATE_MS = 6 * 3_600_000;
/** Drafts are written this far ahead, so there is time to read them. */
export const LOOKAHEAD_MS = 36 * 3_600_000;

export type ItemStatus = "draft" | "approved" | "publishing" | "published" | "failed" | "unknown" | "skipped";
export type Writer = "template" | "v19-ai" | "founder";

export interface QueueItem {
  id: string;
  channel: ChannelId;
  topicId: string;
  slot: string;
  status: ItemStatus;
  title?: string;
  text: string;
  tags: string[];
  imageUrl?: string;
  link?: string;
  /** Everything the post may say; numbers outside it are refused. */
  facts: string;
  writer: Writer;
  /** Waiting for V19 AI to reword the template. The template goes out if the AI is not back in time. */
  aiPending: boolean;
  issues: string[];
  createdAt: string;
  updatedAt: string;
  result?: { at: string; url?: string; error?: string };
}

export interface MarketingSettings {
  paused: boolean;
  /** auto: clean drafts go out on schedule. review: every post waits for the founder's approval. */
  mode: "auto" | "review";
  rule: SlotRule;
  /** DEV articles go out on this day only (0 = Sunday … 6 = Saturday). */
  articleDay: number;
  channels: Record<ChannelId, boolean>;
}

export interface MarketingState {
  settings: MarketingSettings;
  items: QueueItem[];
  /** Topic ids, least recently used first. */
  used: string[];
}

export const DEFAULT_SETTINGS: MarketingSettings = {
  paused: false,
  mode: "auto",
  rule: { days: [2, 4, 6], hour: 13, minute: 23 },
  articleDay: 6,
  channels: { linkedin: true, x: true, instagram: true, devto: true },
};

/** card-01 was posted by hand on 2026-12-06 on LinkedIn, X and Instagram, and the first DEV article was the two-person approval checklist. */
export const SEED_USED = ["card-01", "article-two-person"];

/** Reads a stored document, repairing anything missing or malformed instead of failing. */
export function readMarketingState(raw: unknown): MarketingState {
  const r = (raw && typeof raw === "object" ? raw : {}) as Partial<MarketingState>;
  const s = (r.settings ?? {}) as Partial<MarketingSettings>;
  const rule = s.rule && Array.isArray(s.rule.days) && Number.isInteger(s.rule.hour) && Number.isInteger(s.rule.minute) ? s.rule : DEFAULT_SETTINGS.rule;
  const channels = { ...DEFAULT_SETTINGS.channels };
  for (const id of CHANNEL_IDS) if (typeof s.channels?.[id] === "boolean") channels[id] = s.channels[id];
  return {
    settings: {
      paused: s.paused === true,
      mode: s.mode === "review" ? "review" : "auto",
      rule: { days: rule.days.filter((d) => Number.isInteger(d) && d >= 0 && d <= 6), hour: clamp(rule.hour, 0, 23), minute: clamp(rule.minute, 0, 59) },
      articleDay: Number.isInteger(s.articleDay) ? clamp(s.articleDay!, 0, 6) : DEFAULT_SETTINGS.articleDay,
      channels,
    },
    items: Array.isArray(r.items) ? r.items.filter((i): i is QueueItem => !!i && typeof i.id === "string" && isChannelId(i.channel)) : [],
    used: Array.isArray(r.used) ? r.used.filter((x): x is string => typeof x === "string") : [...SEED_USED],
  };
}

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));

export interface RunContext {
  now: Date;
  /** Channels with working credentials (and, for X, the founder's spend approval). */
  connected: ReadonlySet<ChannelId>;
  features: readonly Topic[];
  /** Posts sent on X this calendar month, for the spend cap. */
  xPostsThisMonth: number;
  newId: () => string;
}

export interface RunPlan {
  next: MarketingState;
  drafted: QueueItem[];
  /** Saved as "publishing"; the caller sends each one. */
  toSend: QueueItem[];
  lapsed: QueueItem[];
}

export function planRun(state: MarketingState, ctx: RunContext): RunPlan {
  const next: MarketingState = structuredClone(state);
  const drafted: QueueItem[] = [], toSend: QueueItem[] = [], lapsed: QueueItem[] = [];
  const nowMs = ctx.now.getTime(), nowIso = ctx.now.toISOString();

  if (!next.settings.paused && next.settings.rule.days.length > 0) {
    const slots = slotsBetween(next.settings.rule, new Date(nowMs - LATE_MS), new Date(nowMs + LOOKAHEAD_MS));
    for (const slot of slots) {
      const slotIso = slot.toISOString();
      if (next.items.some((i) => i.slot === slotIso)) continue;
      const channels = CHANNEL_IDS.filter((c) => next.settings.channels[c] && ctx.connected.has(c));
      if (channels.length === 0) continue;
      const short = pickTopic(shortPostPool(ctx.features, slotCount(next)), next.used);
      const art = dayOfWeek(slot) === next.settings.articleDay ? pickTopic(ARTICLE_TOPICS, next.used) : null;
      for (const c of channels) {
        const t = c === "devto" ? art : short;
        if (!t || !channelFits(c, t)) continue;
        const item = draftItem(c, t, slotIso, nowIso, ctx.newId());
        next.items.push(item); drafted.push(item);
      }
      for (const t of [short, art]) if (t && drafted.some((d) => d.topicId === t.id)) touch(next.used, t.id);
    }
  }

  let xBudget = ctx.xPostsThisMonth;
  for (const item of next.items) {
    // A send cut off mid-run is never retried: its outcome is unknown.
    if (item.status === "publishing" && nowMs - Date.parse(item.updatedAt) > 3_600_000) {
      item.status = "unknown"; item.updatedAt = nowIso; item.result = { at: nowIso, error: "The run stopped while sending; check the channel before posting again." };
    }
    if (item.status !== "draft" && item.status !== "approved") continue;
    const due = Date.parse(item.slot);
    if (due > nowMs) continue;
    if (nowMs - due > LATE_MS) {
      item.status = "skipped"; item.updatedAt = nowIso; item.result = { at: nowIso, error: "Missed its slot; skipped rather than posted late." }; lapsed.push(item); continue;
    }
    if (next.settings.paused || !ctx.connected.has(item.channel) || !next.settings.channels[item.channel]) continue;
    const ready = item.status === "approved" || (next.settings.mode === "auto" && item.issues.length === 0);
    if (!ready) continue;
    if (item.channel === "x") { if (!xSpendAllows(xBudget)) { item.issues = [...new Set([...item.issues, "This month's $2 X budget is used up."])]; continue; } xBudget++; }
    item.status = "publishing"; item.updatedAt = nowIso; toSend.push(item);
  }

  next.items = trim(next.items);
  return { next, drafted, toSend, lapsed };
}

/** What the next slot would post on every enabled channel, connected or not, for the founder to preview. */
export function previewNext(state: MarketingState, features: readonly Topic[], now: Date): { slot: string; posts: QueueItem[] } | null {
  const slot = slotsBetween(state.settings.rule, now, new Date(now.getTime() + 15 * 86_400_000))[0];
  if (!slot) return null;
  const short = pickTopic(shortPostPool(features, slotCount(state)), state.used);
  const art = dayOfWeek(slot) === state.settings.articleDay ? pickTopic(ARTICLE_TOPICS, state.used) : null;
  const posts: QueueItem[] = [];
  for (const c of CHANNEL_IDS) {
    const t = c === "devto" ? art : short;
    if (state.settings.channels[c] && t && channelFits(c, t)) posts.push(draftItem(c, t, slot.toISOString(), now.toISOString(), `preview-${c}`));
  }
  return { slot: slot.toISOString(), posts };
}

export function draftItem(channel: ChannelId, t: Topic, slot: string, nowIso: string, id: string): QueueItem {
  const post = composeTemplate(channel, t);
  const facts = topicFacts(t);
  return {
    id, channel, topicId: t.id, slot, status: "draft", title: post.title, text: post.text, tags: post.tags, imageUrl: post.imageUrl, link: post.link,
    facts, writer: "template", aiPending: true, issues: checkPost(post, facts), createdAt: nowIso, updatedAt: nowIso,
  };
}

/** V19 AI's rewrite replaces the template only when it passes every check; otherwise the template stays. */
export function applyAiRewrite(item: QueueItem, post: { title?: string; text: string } | null, nowIso: string): { item: QueueItem; accepted: boolean; issues: string[] } {
  const out: QueueItem = { ...item, aiPending: false, updatedAt: nowIso };
  if (!post || item.status !== "draft" || item.writer === "founder") return { item: out, accepted: false, issues: post ? ["The post changed before V19 AI finished."] : ["V19 AI gave no usable answer."] };
  const candidate = { channel: item.channel, title: post.title ?? item.title, text: post.text, tags: item.tags, imageUrl: item.imageUrl, link: item.link };
  const issues = checkPost(candidate, item.facts);
  if (issues.length) return { item: out, accepted: false, issues };
  return { item: { ...out, title: candidate.title, text: candidate.text, writer: "v19-ai", issues: [] }, accepted: true, issues: [] };
}

export type FounderAction =
  | { kind: "approve" | "skip" | "reopen"; id: string }
  | { kind: "edit"; id: string; text: string; title?: string }
  | { kind: "settings"; settings: Partial<Pick<MarketingSettings, "paused" | "mode" | "articleDay">> & { days?: number[]; hour?: number; minute?: number; channels?: Partial<Record<ChannelId, boolean>> } };

/** Applies one founder action; null when it does not apply (unknown post, or a post already sent). */
export function applyFounderAction(state: MarketingState, a: FounderAction, nowIso: string): MarketingState | null {
  const next = structuredClone(state);
  if (a.kind === "settings") {
    const s = next.settings, x = a.settings;
    if (typeof x.paused === "boolean") s.paused = x.paused;
    if (x.mode === "auto" || x.mode === "review") s.mode = x.mode;
    if (Number.isInteger(x.articleDay)) s.articleDay = clamp(x.articleDay!, 0, 6);
    if (Array.isArray(x.days)) s.rule = { ...s.rule, days: [...new Set(x.days.filter((d) => Number.isInteger(d) && d >= 0 && d <= 6))].sort() };
    if (Number.isInteger(x.hour)) s.rule = { ...s.rule, hour: clamp(x.hour!, 0, 23) };
    if (Number.isInteger(x.minute)) s.rule = { ...s.rule, minute: clamp(x.minute!, 0, 59) };
    for (const id of CHANNEL_IDS) if (typeof x.channels?.[id] === "boolean") s.channels[id] = x.channels[id]!;
    return next;
  }
  const item = next.items.find((i) => i.id === a.id);
  if (!item) return null;
  const open = item.status === "draft" || item.status === "approved";
  switch (a.kind) {
    case "approve": if (!open || item.issues.some((i) => !i.startsWith("This month's"))) return null; item.status = "approved"; break;
    case "skip": if (!open) return null; item.status = "skipped"; item.result = { at: nowIso, error: "Skipped by the founder." }; break;
    case "reopen": if (item.status !== "skipped" || Date.parse(item.slot) + LATE_MS < Date.parse(nowIso)) return null; item.status = "draft"; item.result = undefined; break;
    case "edit": {
      if (!open) return null;
      item.text = a.text.trim(); if (a.title !== undefined) item.title = a.title.trim();
      item.writer = "founder"; item.aiPending = false; item.status = "draft";
      // The founder's own words may carry new facts; only the hard rules still apply.
      item.issues = checkPost({ channel: item.channel, title: item.title, text: item.text, tags: item.tags, imageUrl: item.imageUrl, link: item.link }, `${item.facts}\n${item.text}\n${item.title ?? ""}`);
      break;
    }
  }
  item.updatedAt = nowIso;
  return next;
}

/** Records the outcome of one send. */
export function recordSend(state: MarketingState, id: string, outcome: { ok: true; url?: string } | { ok: false; error: string; unknown: boolean }, nowIso: string): MarketingState {
  const next = structuredClone(state);
  const item = next.items.find((i) => i.id === id);
  if (!item || item.status !== "publishing") return next;
  item.updatedAt = nowIso;
  if (outcome.ok) { item.status = "published"; item.result = { at: nowIso, url: outcome.url }; }
  else { item.status = outcome.unknown ? "unknown" : "failed"; item.result = { at: nowIso, error: outcome.error.slice(0, 300) }; }
  return next;
}

/**
 * Gives back posts a run marked "publishing" but never sent (it ran out of time first): each goes
 * back to the status it had before the run, so the next run sends it, instead of the post being
 * called "unknown" an hour later and never going out. Only posts still "publishing" are touched.
 */
export function releaseUnsent(state: MarketingState, prior: ReadonlyMap<string, ItemStatus>, nowIso: string): MarketingState {
  const next = structuredClone(state);
  for (const item of next.items) {
    const before = prior.get(item.id);
    if (!before || item.status !== "publishing") continue;
    item.status = before; item.updatedAt = nowIso;
  }
  return next;
}

/** Posts waiting for a V19 AI rewrite that still have time before their slot. */
export function aiJobs(state: MarketingState, now: Date, limit = 8): QueueItem[] {
  return state.items.filter((i) => i.aiPending && i.status === "draft" && i.writer === "template" && Date.parse(i.slot) - now.getTime() > 20 * 60_000).slice(0, limit);
}

export function xPostsInMonth(state: MarketingState, now: Date): number {
  const ym = now.toISOString().slice(0, 7);
  return state.items.filter((i) => i.channel === "x" && (i.status === "published" || i.status === "publishing" || i.status === "unknown") && (i.result?.at ?? i.updatedAt).startsWith(ym)).length;
}

function slotCount(s: MarketingState): number { return new Set(s.items.map((i) => i.slot)).size; }
function touch(used: string[], id: string) { const i = used.indexOf(id); if (i >= 0) used.splice(i, 1); used.push(id); }
function trim(items: QueueItem[]): QueueItem[] {
  if (items.length <= MAX_ITEMS) return items;
  const open = items.filter((i) => i.status === "draft" || i.status === "approved" || i.status === "publishing");
  const done = items.filter((i) => !open.includes(i)).sort((a, b) => b.slot.localeCompare(a.slot)).slice(0, Math.max(0, MAX_ITEMS - open.length));
  return [...open, ...done].sort((a, b) => a.slot.localeCompare(b.slot));
}

export { CHANNELS };
