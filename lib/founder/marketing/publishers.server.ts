/**
 * Sends one post through a channel's official API. A clear refusal (4xx) is "failed"; a timeout,
 * network error or 5xx is "unknown", because the post may have gone out, and is never retried.
 * Provider error bodies are shortened and never contain the keys.
 */
import "server-only";
import { randomBytes } from "node:crypto";
import type { ChannelKeys } from "./credentials.server";
import type { QueueItem } from "./queue";
import { oauthHeader } from "./xOauth";

export type SendOutcome = { ok: true; url?: string } | { ok: false; error: string; unknown: boolean };

const TIMEOUT_MS = 25_000;
const LINKEDIN_VERSION = process.env.MARKETING_LINKEDIN_API_VERSION?.match(/^\d{6}$/)?.[0] ?? "202610";

async function call(url: string, init: RequestInit): Promise<{ status: number; json: unknown; text: string } | { error: string }> {
  try {
    const res = await fetch(url, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS), cache: "no-store" });
    const text = await res.text();
    let json: unknown = null; try { json = JSON.parse(text); } catch { /* not JSON */ }
    return { status: res.status, json, text };
  } catch (e) {
    return { error: e instanceof Error && e.name === "TimeoutError" ? "timed out" : "network error" };
  }
}

function fail(r: { status: number; text: string } | { error: string }, what: string): SendOutcome {
  if ("error" in r) return { ok: false, error: `${what}: ${r.error}`, unknown: true };
  return { ok: false, error: `${what}: HTTP ${r.status} ${r.text.replace(/\s+/g, " ").slice(0, 200)}`, unknown: r.status >= 500 };
}

export async function sendPost(item: QueueItem, keys: ChannelKeys): Promise<SendOutcome> {
  switch (item.channel) {
    case "devto": return keys.devto ? sendDevto(item, keys.devto.apiKey) : notConnected();
    case "x": return keys.x ? sendX(item, keys.x) : notConnected();
    case "instagram": return keys.instagram ? sendInstagram(item, keys.instagram) : notConnected();
    case "linkedin": return keys.linkedin ? sendLinkedIn(item, keys.linkedin) : notConnected();
  }
}

const notConnected = (): SendOutcome => ({ ok: false, error: "The channel is not connected.", unknown: false });

async function sendDevto(item: QueueItem, apiKey: string): Promise<SendOutcome> {
  const r = await call("https://dev.to/api/articles", {
    method: "POST",
    headers: { "api-key": apiKey, "Content-Type": "application/json", Accept: "application/vnd.forem.api-v1+json", "User-Agent": "V19-marketing" },
    body: JSON.stringify({ article: { title: item.title, body_markdown: item.text, published: true, tags: item.tags, ...(item.imageUrl ? { main_image: item.imageUrl } : {}) } }),
  });
  if ("error" in r || r.status >= 300) return fail(r, "DEV");
  const url = (r.json as { url?: unknown } | null)?.url;
  return { ok: true, url: typeof url === "string" ? url : undefined };
}

async function sendX(item: QueueItem, keys: NonNullable<ChannelKeys["x"]>): Promise<SendOutcome> {
  const url = "https://api.x.com/2/tweets";
  const r = await call(url, {
    method: "POST",
    headers: {
      Authorization: keys.kind === "bearer" ? `Bearer ${keys.accessToken}` : oauthHeader("POST", url, keys.keys, randomBytes(16).toString("hex"), Math.floor(Date.now() / 1000)),
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ text: item.text }),
  });
  if ("error" in r || r.status >= 300) return fail(r, "X");
  const id = (r.json as { data?: { id?: unknown } } | null)?.data?.id;
  return { ok: true, url: typeof id === "string" ? `https://x.com/v19changesafety/status/${id}` : undefined };
}

async function sendInstagram(item: QueueItem, keys: NonNullable<ChannelKeys["instagram"]>): Promise<SendOutcome> {
  if (!item.imageUrl) return { ok: false, error: "Instagram needs an image.", unknown: false };
  const base = `https://graph.instagram.com/${encodeURIComponent(keys.userId)}`;
  const auth = { Authorization: `Bearer ${keys.accessToken}`, "Content-Type": "application/json" };
  // 1. A media container: Instagram fetches the image from its public URL. Nothing is posted yet.
  const created = await call(`${base}/media`, { method: "POST", headers: auth, body: JSON.stringify({ image_url: item.imageUrl, caption: item.text }) });
  if ("error" in created) return { ok: false, error: `Instagram: ${created.error} before anything was posted`, unknown: false };
  const containerId = (created.json as { id?: unknown } | null)?.id;
  if (created.status >= 300 || typeof containerId !== "string") return { ok: false, error: `Instagram: HTTP ${created.status} ${created.text.slice(0, 200)}`, unknown: false };
  // 2. Wait until Instagram has processed the image (usually a few seconds).
  for (let i = 0; i < 6; i++) {
    const st = await call(`https://graph.instagram.com/${encodeURIComponent(containerId)}?fields=status_code`, { headers: auth });
    const code = !("error" in st) ? (st.json as { status_code?: unknown } | null)?.status_code : null;
    if (code === "FINISHED") break;
    if (code === "ERROR" || code === "EXPIRED") return { ok: false, error: `Instagram could not process the image (${code}).`, unknown: false };
    await new Promise((r) => setTimeout(r, 3_000));
  }
  // 3. Publish. From here an error means the post may exist.
  const pub = await call(`${base}/media_publish`, { method: "POST", headers: auth, body: JSON.stringify({ creation_id: containerId }) });
  if ("error" in pub || pub.status >= 300) return fail(pub, "Instagram");
  const mediaId = (pub.json as { id?: unknown } | null)?.id;
  let permalink: string | undefined;
  if (typeof mediaId === "string") {
    const m = await call(`https://graph.instagram.com/${encodeURIComponent(mediaId)}?fields=permalink`, { headers: auth });
    const p = !("error" in m) ? (m.json as { permalink?: unknown } | null)?.permalink : undefined;
    if (typeof p === "string") permalink = p;
  }
  return { ok: true, url: permalink };
}

async function sendLinkedIn(item: QueueItem, keys: NonNullable<ChannelKeys["linkedin"]>): Promise<SendOutcome> {
  // Samir, 2026-12-07: post only as the Vision XIX Labs company page, never from or on a personal profile.
  if (!isCompanyPage(keys.organizationUrn)) return { ok: false, error: "LinkedIn author is not a company page; refused (personal profiles are never used)", unknown: false };
  const headers = { Authorization: `Bearer ${keys.accessToken}`, "LinkedIn-Version": LINKEDIN_VERSION, "X-Restli-Protocol-Version": "2.0.0", "Content-Type": "application/json" };
  let media: { id: string; altText: string } | null = null;
  if (item.imageUrl) {
    // Upload the card first; an upload failure posts nothing.
    const init = await call("https://api.linkedin.com/rest/images?action=initializeUpload", { method: "POST", headers, body: JSON.stringify({ initializeUploadRequest: { owner: keys.organizationUrn } }) });
    const v = !("error" in init) && init.status < 300 ? (init.json as { value?: { uploadUrl?: unknown; image?: unknown } } | null)?.value : null;
    if (!v || typeof v.uploadUrl !== "string" || typeof v.image !== "string") return { ok: false, error: `LinkedIn image upload could not start${"error" in init ? `: ${init.error}` : `: HTTP ${init.status}`}`, unknown: false };
    const bytes = await fetch(item.imageUrl, { signal: AbortSignal.timeout(TIMEOUT_MS) }).then((r) => (r.ok ? r.arrayBuffer() : null)).catch(() => null);
    if (!bytes) return { ok: false, error: "The card image could not be read.", unknown: false };
    const put = await fetch(v.uploadUrl, { method: "PUT", headers: { Authorization: `Bearer ${keys.accessToken}` }, body: bytes, signal: AbortSignal.timeout(TIMEOUT_MS) }).catch(() => null);
    if (!put || put.status >= 300) return { ok: false, error: "LinkedIn did not accept the image upload.", unknown: false };
    media = { id: v.image, altText: item.text.split("\n")[0].slice(0, 120) };
  }
  const r = await call("https://api.linkedin.com/rest/posts", {
    method: "POST", headers,
    body: JSON.stringify({
      author: keys.organizationUrn, commentary: escapeLinkedIn(item.text), visibility: "PUBLIC",
      distribution: { feedDistribution: "MAIN_FEED", targetEntities: [], thirdPartyDistributionChannels: [] },
      lifecycleState: "PUBLISHED", isReshareDisabledByAuthor: false,
      ...(media ? { content: { media } } : {}),
    }),
  });
  if ("error" in r || r.status >= 300) return fail(r, "LinkedIn");
  return { ok: true, url: "https://www.linkedin.com/company/111610834/admin/page-posts/published/" };
}

/** LinkedIn's "little text" format treats these characters as markup unless escaped. */
/** True only for a LinkedIn organization (company page) URN; a person URN (urn:li:person:…) is refused. */
export function isCompanyPage(urn: string): boolean {
  return /^urn:li:organization:\d{1,20}$/.test(urn.trim());
}

export function escapeLinkedIn(text: string): string {
  return text.replace(/[\\|{}@\[\]()<>*_~]/g, (c) => `\\${c}`);
}
