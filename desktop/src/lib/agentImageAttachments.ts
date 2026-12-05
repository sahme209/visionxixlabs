/**
 * Images pasted, dropped or attached in the Agent composer.
 *
 * Each image is scaled so its long edge is at most 1568 px (what vision models
 * use anyway), re-encoded, and sent as base64 with the next message. The server
 * re-checks everything (lib/ai/agentImages.ts); these limits only keep the
 * request small and give a clear message before anything is sent.
 */
export const MAX_COMPOSER_IMAGES = 4;
export const MAX_IMAGE_EDGE = 1568;
/** Keep each encoded image under the server's 1,000,000-byte limit. */
const MAX_ENCODED_BYTES = 950_000;
const ACCEPTED = new Set(["image/png", "image/jpeg", "image/gif", "image/webp"]);

export type ComposerImage = {
  id: string;
  name: string;
  mediaType: "image/png" | "image/jpeg";
  /** Base64 without the data: prefix; this is what the server receives. */
  data: string;
  /** data: URL for the thumbnail. */
  previewUrl: string;
};

export function isAcceptedImageFile(file: { type: string }): boolean {
  return ACCEPTED.has(file.type);
}

/** Scale (width, height) to fit within maxEdge, never enlarging. */
export function fitWithin(width: number, height: number, maxEdge = MAX_IMAGE_EDGE): { width: number; height: number } {
  if (!(width > 0) || !(height > 0)) return { width: 0, height: 0 };
  const scale = Math.min(1, maxEdge / Math.max(width, height));
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

/** Bytes represented by a base64 string (without padding overcount). */
export function base64Bytes(data: string): number {
  const padding = data.endsWith("==") ? 2 : data.endsWith("=") ? 1 : 0;
  return Math.floor((data.length * 3) / 4) - padding;
}

/** Picks files the composer can take, and says why any were left out. */
export function selectImageFiles(files: readonly File[], alreadyAttached: number): { accepted: File[]; message: string | null } {
  const images = files.filter(isAcceptedImageFile);
  const room = Math.max(0, MAX_COMPOSER_IMAGES - alreadyAttached);
  const accepted = images.slice(0, room);
  if (images.length < files.length) return { accepted, message: "Only PNG, JPEG, GIF and WebP images can be attached here. Use the paperclip for text files." };
  if (images.length > room) return { accepted, message: `You can attach up to ${MAX_COMPOSER_IMAGES} images to one message.` };
  return { accepted, message: null };
}

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("image_unreadable"));
    image.src = url;
  });
}

function readAsDataUrl(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => typeof reader.result === "string" ? resolve(reader.result) : reject(new Error("image_unreadable"));
    reader.onerror = () => reject(new Error("image_unreadable"));
    reader.readAsDataURL(file);
  });
}

let nextId = 0;

/** Reads, scales and encodes one image file. PNG is kept when it fits; otherwise JPEG. */
export async function prepareComposerImage(file: File): Promise<ComposerImage> {
  const source = await readAsDataUrl(file);
  const image = await loadImage(source);
  const size = fitWithin(image.naturalWidth, image.naturalHeight);
  if (!size.width) throw new Error("image_unreadable");
  const canvas = document.createElement("canvas");
  canvas.width = size.width;
  canvas.height = size.height;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("image_unreadable");
  context.drawImage(image, 0, 0, size.width, size.height);
  const attempts: Array<["image/png" | "image/jpeg", number | undefined]> = [["image/png", undefined], ["image/jpeg", 0.85], ["image/jpeg", 0.7], ["image/jpeg", 0.55]];
  for (const [mediaType, quality] of attempts) {
    // Screenshots compress well as PNG and stay sharp; photos fall through to JPEG.
    if (mediaType === "image/jpeg") {
      context.globalCompositeOperation = "destination-over";
      context.fillStyle = "#ffffff";
      context.fillRect(0, 0, size.width, size.height);
    }
    const url = canvas.toDataURL(mediaType, quality);
    const data = url.slice(url.indexOf(",") + 1);
    if (url.startsWith(`data:${mediaType};base64,`) && base64Bytes(data) <= MAX_ENCODED_BYTES) {
      const name = (file.name || "pasted-image").replace(/\.[A-Za-z0-9]+$/, "") + (mediaType === "image/png" ? ".png" : ".jpg");
      return { id: `img_${Date.now()}_${++nextId}`, name, mediaType, data, previewUrl: url };
    }
  }
  throw new Error("image_too_large");
}

/** Saved user turns carry "[Attached image: name]" lines; split them off for display. */
export function splitImageNotes(content: string): { text: string; imageNames: string[] } {
  const imageNames: string[] = [];
  const kept = content.split("\n").filter(line => {
    const match = /^\[Attached image: (.{1,80})\]$/.exec(line.trim());
    if (match) { imageNames.push(match[1]); return false; }
    return true;
  });
  return { text: imageNames.length ? kept.join("\n").trimEnd() : content, imageNames };
}
