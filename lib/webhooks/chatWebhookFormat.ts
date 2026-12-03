/**
 * Chat destinations for self-serve webhooks. Pure, client-safe.
 *
 * When an endpoint's address is a Discord, Google Chat or Slack incoming-webhook URL, V19 posts a
 * short readable message in that tool's format instead of the signed JSON envelope, so a team can
 * get release events in a channel without running a receiver. Detection is by exact host and path
 * prefix only; every other address keeps the canonical envelope.
 */
import type { WebhookEnvelope } from "./buildWebhookPayload";
import { WEBHOOK_EVENT_CATALOG } from "./webhookEventCatalog";

export type ChatDestination = "discord" | "google_chat" | "slack";

export const CHAT_DESTINATION_LABEL: Record<ChatDestination, string> = {
  discord: "Discord",
  google_chat: "Google Chat",
  slack: "Slack incoming webhook",
};

export function chatDestination(url: string): ChatDestination | null {
  let u: URL;
  try { u = new URL(url); } catch { return null; }
  if (u.protocol !== "https:" || u.username || u.password || (u.port && u.port !== "443")) return null;
  const host = u.hostname.toLowerCase();
  if ((host === "discord.com" || host === "discordapp.com" || host === "ptb.discord.com" || host === "canary.discord.com") && /^\/api\/(v\d+\/)?webhooks\/\d+\/[A-Za-z0-9_-]+\/?$/.test(u.pathname)) return "discord";
  if (host === "chat.googleapis.com" && /^\/v1\/spaces\/[A-Za-z0-9_-]+\/messages$/.test(u.pathname)) return "google_chat";
  if (host === "hooks.slack.com" && /^\/services\/[A-Za-z0-9]+\/[A-Za-z0-9]+\/[A-Za-z0-9]+$/.test(u.pathname)) return "slack";
  return null;
}

/** Fields worth showing in a channel, in this order, when the event carries them as short text. */
const DETAIL_FIELDS = ["repository", "environment", "service", "commit", "reason", "actor", "status", "url"] as const;
const MAX_FIELD = 200;
const MAX_TEXT = 1800;

const clean = (v: string) => v.replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/@(everyone|here)/gi, "@​$1").trim();

/** Plain message text for an event: what happened, then up to eight short detail lines. */
export function chatMessageText(envelope: Pick<WebhookEnvelope, "type" | "data">): string {
  const entry = WEBHOOK_EVENT_CATALOG.find((e) => e.kind === envelope.type);
  const lines = [`V19 · ${envelope.type}`, entry ? entry.description : envelope.type === "webhook.ping" ? "Test message from V19 Webhooks. This channel will receive the events you chose." : "A V19 event."];
  const data = envelope.data && typeof envelope.data === "object" ? envelope.data : {};
  for (const key of DETAIL_FIELDS) {
    const v = (data as Record<string, unknown>)[key];
    if (typeof v === "string" && v.trim()) lines.push(`${key}: ${clean(v).slice(0, MAX_FIELD)}`);
    else if (typeof v === "number" && Number.isFinite(v)) lines.push(`${key}: ${v}`);
  }
  const text = lines.join("\n");
  return text.length > MAX_TEXT ? `${text.slice(0, MAX_TEXT - 1)}…` : text;
}

/** JSON body for the destination: Discord uses `content` with mentions disabled; Google Chat and Slack use `text`. */
export function chatMessageBody(dest: ChatDestination, envelope: Pick<WebhookEnvelope, "type" | "data">): string {
  const text = chatMessageText(envelope);
  if (dest === "discord") return JSON.stringify({ content: text, allowed_mentions: { parse: [] } });
  return JSON.stringify({ text });
}
