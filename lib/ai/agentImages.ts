import { createHash } from "node:crypto";

/**
 * Images a person pastes or drops into the Agent composer.
 *
 * They travel with the current request only, as base64 data, and reach the
 * model as image parts. The server re-checks every image here (count, type by
 * magic bytes, decoded size) and never trusts the client's declared type.
 * Request bodies on the hosted platform are capped near 4.5 MB, so the total
 * is kept well under that; the desktop downsizes before sending.
 */
export const AGENT_IMAGE_MEDIA_TYPES = ["image/png", "image/jpeg", "image/gif", "image/webp"] as const;
export type AgentImageMediaType = (typeof AGENT_IMAGE_MEDIA_TYPES)[number];
export type AgentImage = Readonly<{ name: string; mediaType: AgentImageMediaType; data: string }>;

export const MAX_AGENT_IMAGES = 4;
export const MAX_AGENT_IMAGE_BYTES = 1_000_000;
export const MAX_AGENT_IMAGE_TOTAL_BYTES = 2_500_000;
/**
 * Conservative input tokens charged per image when a hold is quoted ahead of
 * the call. Providers scale images to about 1.15 megapixels (about 1,600
 * tokens on Anthropic); 3,000 leaves room for other providers' tiling. The
 * settled charge always uses the provider-reported usage.
 */
export const AGENT_IMAGE_ESTIMATED_TOKENS = 3_000;

const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;

function sniff(bytes: Buffer): AgentImageMediaType | null {
  if (bytes.length >= 8 && bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "image/png";
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (bytes.length >= 6 && (bytes.subarray(0, 6).toString("latin1") === "GIF87a" || bytes.subarray(0, 6).toString("latin1") === "GIF89a")) return "image/gif";
  if (bytes.length >= 12 && bytes.subarray(0, 4).toString("latin1") === "RIFF" && bytes.subarray(8, 12).toString("latin1") === "WEBP") return "image/webp";
  return null;
}

function safeName(value: unknown, index: number): string {
  const raw = typeof value === "string" ? value : "";
  // Display label only: no paths, controls or markup-relevant brackets.
  const cleaned = raw.split(/[\\/]/).pop()!.replace(/[\u0000-\u001f\u007f[\]<>]/g, "").trim().slice(0, 80);
  return cleaned || `image-${index + 1}`;
}

export type AgentImageParseResult =
  | { ok: true; images: AgentImage[] }
  | { ok: false; error: "invalid_images" | "too_many_images" | "image_too_large" | "unsupported_image_type" };

/** Validates untrusted request JSON. Absent means no images. */
export function parseAgentImages(value: unknown): AgentImageParseResult {
  if (value === undefined || value === null) return { ok: true, images: [] };
  if (!Array.isArray(value)) return { ok: false, error: "invalid_images" };
  if (value.length > MAX_AGENT_IMAGES) return { ok: false, error: "too_many_images" };
  const images: AgentImage[] = [];
  let total = 0;
  for (const [index, entry] of value.entries()) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) return { ok: false, error: "invalid_images" };
    const { name, mediaType, data } = entry as Record<string, unknown>;
    if (typeof data !== "string" || data.length === 0 || data.length > Math.ceil(MAX_AGENT_IMAGE_BYTES / 3) * 4 + 4 || data.length % 4 !== 0 || !BASE64.test(data)) {
      return { ok: false, error: typeof data === "string" && data.length > Math.ceil(MAX_AGENT_IMAGE_BYTES / 3) * 4 + 4 ? "image_too_large" : "invalid_images" };
    }
    const bytes = Buffer.from(data, "base64");
    if (bytes.length === 0) return { ok: false, error: "invalid_images" };
    if (bytes.length > MAX_AGENT_IMAGE_BYTES) return { ok: false, error: "image_too_large" };
    total += bytes.length;
    if (total > MAX_AGENT_IMAGE_TOTAL_BYTES) return { ok: false, error: "image_too_large" };
    const sniffed = sniff(bytes);
    if (!sniffed) return { ok: false, error: "unsupported_image_type" };
    // The declared type is advisory; a mismatch is refused rather than relabelled.
    if (mediaType !== undefined && mediaType !== sniffed) return { ok: false, error: "unsupported_image_type" };
    images.push(Object.freeze({ name: safeName(name, index), mediaType: sniffed, data }));
  }
  return { ok: true, images };
}

/** Binds a credit quote to the exact images sent. Empty list -> stable empty digest. */
export function agentImagesDigest(images: readonly AgentImage[] | undefined): string {
  const hash = createHash("sha256");
  for (const image of images ?? []) hash.update(JSON.stringify([image.mediaType, image.data.length])).update(image.data).update("\u0000");
  return hash.digest("hex");
}

/** Text kept in the conversation history in place of the image bytes. */
export function agentImageHistoryNote(images: readonly AgentImage[]): string {
  return images.map(image => `[Attached image: ${image.name}]`).join("\n");
}
