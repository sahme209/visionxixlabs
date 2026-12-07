/**
 * IO boundary for the marketing autopilot: reads the queue document, plans with the pure kernel,
 * saves before sending, sends through the official APIs and records every step in the audit log.
 * Costs nothing to run: drafts come from V19's own records, and V19 AI rewrites them for free when
 * it is reachable (V19_AI_URL, or the GitHub Actions worker that pulls jobs).
 */
import "server-only";
import { randomUUID } from "node:crypto";
import { prisma } from "@/lib/db";
import { CHANGELOG } from "@/lib/marketing/changelog";
import { V19_AI_MODEL_ID } from "@/lib/ai/v19ai/v19AiModelSlot";
import { readFounderDoc, saveFounderDoc } from "@/lib/founder/founderDocs";
import { CHANNEL_IDS, type ChannelId } from "./channels";
import { aiPrompt, parseAiAnswer, type ComposedPost } from "./compose";
import { readChannelKeys, type ChannelKeys } from "./credentials.server";
import { sendPost } from "./publishers.server";
import { aiJobs, applyAiRewrite, MARKETING_DOC, planRun, readMarketingState, recordSend, xPostsInMonth, type MarketingState, type QueueItem } from "./queue";
import { ARTICLE_TOPICS, CARD_TOPICS, FILM_TOPICS, featureTopics, type Topic } from "./topics";

export const MARKETING_ACTOR = "marketing-autopilot@v19";

export function allTopics(): Topic[] { return [...CARD_TOPICS, ...FILM_TOPICS, ...ARTICLE_TOPICS, ...featureTopics(CHANGELOG)]; }

export async function audit(action: string, metadata: Record<string, unknown>, actor = "system"): Promise<void> {
  try { await prisma.auditLog.create({ data: { action, actor, metadata: { by: MARKETING_ACTOR, ...metadata } as object } }); } catch { /* best-effort */ }
}

/** Channels that can post now: keys present, and for X the founder's approved spend (granted 2026-12-06). */
export function connectedChannels(keys: ChannelKeys): Set<ChannelId> {
  return new Set(CHANNEL_IDS.filter((c) => !!keys[c]));
}

async function save(version: number, summary: string, next: (s: MarketingState) => MarketingState) {
  return saveFounderDoc(MARKETING_DOC, version, MARKETING_ACTOR, summary, (cur) => next(readMarketingState(cur)));
}

export interface RunReport { drafted: number; sent: number; failed: number; lapsed: number; rewritten: number; skipped?: "changed" }

export async function runMarketingAutopilot(now = new Date()): Promise<RunReport> {
  const { keys } = await readChannelKeys({ refresh: true, now });
  const connected = connectedChannels(keys);
  const doc = await readFounderDoc(MARKETING_DOC);
  const state = readMarketingState(doc.document);
  const plan = planRun(state, { now, connected, features: featureTopics(CHANGELOG), xPostsThisMonth: xPostsInMonth(state, now), newId: () => `mp_${randomUUID().slice(0, 12)}` });
  if (plan.drafted.length === 0 && plan.toSend.length === 0 && plan.lapsed.length === 0 && !plan.next.items.some((i, k) => i.status !== state.items[k]?.status)) {
    return { drafted: 0, sent: 0, failed: 0, lapsed: 0, rewritten: await rewriteWithDirectV19Ai(now) };
  }

  // Save first, with the due posts marked "publishing": a second run can never send them again.
  const saved = await saveFounderDoc(MARKETING_DOC, doc.version, MARKETING_ACTOR, `Marketing run: ${plan.drafted.length} drafted, ${plan.toSend.length} to send`, () => plan.next);
  if (!saved) return { drafted: 0, sent: 0, failed: 0, lapsed: 0, rewritten: 0, skipped: "changed" };
  for (const d of plan.drafted) await audit("marketing.post_drafted", { id: d.id, channel: d.channel, topic: d.topicId, slot: d.slot, issues: d.issues.length });
  for (const l of plan.lapsed) await audit("marketing.post_lapsed", { id: l.id, channel: l.channel, slot: l.slot });

  let sent = 0, failed = 0;
  for (const item of plan.toSend) {
    const outcome = await sendPost(item, keys);
    const nowIso = new Date().toISOString();
    for (let attempt = 0; attempt < 3; attempt++) {
      const cur = await readFounderDoc(MARKETING_DOC);
      const r = await save(cur.version, `${item.channel} post ${outcome.ok ? "published" : "not published"}`, (s) => recordSend(s, item.id, outcome, nowIso));
      if (r) break;
    }
    if (outcome.ok) sent++; else failed++;
    await audit(outcome.ok ? "marketing.post_published" : outcome.unknown ? "marketing.post_unknown" : "marketing.post_failed",
      { id: item.id, channel: item.channel, topic: item.topicId, writer: item.writer, ...(outcome.ok ? { url: outcome.url ?? null } : { error: outcome.error }) });
  }

  const rewritten = await rewriteWithDirectV19Ai(now);
  return { drafted: plan.drafted.length, sent, failed, lapsed: plan.lapsed.length, rewritten };
}

/** When V19 AI is reachable over HTTP (an Ollama or vLLM server), reword pending drafts in this run. */
async function rewriteWithDirectV19Ai(now: Date): Promise<number> {
  const base = (process.env.V19_AI_URL ?? process.env.V19_SUPPORT_AI_URL)?.trim().replace(/\/$/, "");
  if (!base) return 0;
  const jobs = aiJobs(readMarketingState((await readFounderDoc(MARKETING_DOC)).document), now, 3);
  let n = 0;
  for (const job of jobs) {
    const topic = allTopics().find((t) => t.id === job.topicId);
    if (!topic) continue;
    const tpl: ComposedPost = { channel: job.channel, title: job.title, text: job.text, tags: job.tags, imageUrl: job.imageUrl, link: job.link };
    const prompt = aiPrompt(job.channel, topic, tpl);
    let answer: string | null = null;
    try {
      const res = await fetch(`${base}/v1/chat/completions`, {
        method: "POST", signal: AbortSignal.timeout(60_000),
        headers: { "Content-Type": "application/json", ...(process.env.V19_AI_KEY ? { Authorization: `Bearer ${process.env.V19_AI_KEY}` } : {}) },
        body: JSON.stringify({ model: process.env.V19_AI_MODEL || V19_AI_MODEL_ID, temperature: 0.5, max_tokens: job.channel === "devto" ? 2_000 : 500, messages: [{ role: "system", content: prompt.system }, { role: "user", content: prompt.user }] }),
      });
      if (res.ok) answer = ((await res.json()) as { choices?: Array<{ message?: { content?: string } }> }).choices?.[0]?.message?.content ?? null;
    } catch { answer = null; }
    if (await acceptAiAnswer(job.id, answer ? parseAiAnswer(job.channel, tpl, answer) : null, "direct")) n++;
  }
  return n;
}

/** Stores a V19 AI answer for one queued post (from the direct call or the GitHub worker). True when it replaced the template. */
export async function acceptAiAnswer(id: string, post: { title?: string; text: string } | null, via: "direct" | "worker"): Promise<boolean> {
  for (let attempt = 0; attempt < 3; attempt++) {
    const cur = await readFounderDoc(MARKETING_DOC);
    const state = readMarketingState(cur.document);
    const item = state.items.find((i) => i.id === id);
    if (!item || !item.aiPending) return false;
    const r = applyAiRewrite(item, post, new Date().toISOString());
    const saved = await saveFounderDoc(MARKETING_DOC, cur.version, MARKETING_ACTOR, r.accepted ? `V19 AI rewrote the ${item.channel} post` : `V19 AI draft for ${item.channel} not used`,
      (c) => { const s = readMarketingState(c); s.items = s.items.map((i) => (i.id === id ? r.item : i)); return s; });
    if (!saved) continue;
    await audit(r.accepted ? "marketing.v19ai_rewrite_used" : "marketing.v19ai_rewrite_refused", { id, channel: item.channel, via, ...(r.accepted ? {} : { reasons: r.issues.slice(0, 3) }) });
    return r.accepted;
  }
  return false;
}

/** What /api/v19-ai/jobs hands the worker: the prompt only, never keys. */
export async function readAiJobs(now = new Date()): Promise<Array<{ id: string; channel: ChannelId; system: string; user: string; maxTokens: number }>> {
  const state = readMarketingState((await readFounderDoc(MARKETING_DOC)).document);
  const topics = allTopics();
  return aiJobs(state, now).flatMap((job: QueueItem) => {
    const topic = topics.find((t) => t.id === job.topicId);
    if (!topic) return [];
    const p = aiPrompt(job.channel, topic, { channel: job.channel, title: job.title, text: job.text, tags: job.tags, imageUrl: job.imageUrl, link: job.link });
    return [{ id: job.id, channel: job.channel, system: p.system, user: p.user, maxTokens: job.channel === "devto" ? 2_000 : 500 }];
  });
}

export async function readTemplateFor(id: string): Promise<ComposedPost | null> {
  const s = readMarketingState((await readFounderDoc(MARKETING_DOC)).document);
  const i = s.items.find((x) => x.id === id);
  return i ? { channel: i.channel, title: i.title, text: i.text, tags: i.tags, imageUrl: i.imageUrl, link: i.link } : null;
}
