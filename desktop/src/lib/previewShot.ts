/**
 * Shrinks the preview window's own picture of its page (a PNG from the native side) to a small JPEG before
 * it leaves the desktop: long side at most PREVIEW_SCREENSHOT_MAX_SIDE, at most PREVIEW_MAX_SCREENSHOT_BYTES.
 * Returns null when no picture within the limit can be made; a visit is then recorded without that picture.
 */
import { PREVIEW_MAX_SCREENSHOT_BYTES, screenshotSize } from "../../../lib/preview/previewKernel";

export interface ShrunkPicture { width: number; height: number; dataBase64: string }

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

const toJpeg = (canvas: HTMLCanvasElement, quality: number) => new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", quality));

export async function shrinkToJpeg(png: ArrayBuffer | Uint8Array): Promise<ShrunkPicture | null> {
  if (typeof document === "undefined" || typeof createImageBitmap !== "function") return null;
  let bitmap: ImageBitmap;
  try { bitmap = await createImageBitmap(new Blob([png as BlobPart], { type: "image/png" })); } catch { return null; }
  try {
    const full = screenshotSize(bitmap.width, bitmap.height);
    if (!full) return null;
    // Smaller and softer until it fits; a page that still does not fit is not kept.
    for (const [scale, quality] of [[1, 0.72], [1, 0.5], [0.75, 0.5], [0.5, 0.45]] as const) {
      const width = Math.max(16, Math.round(full.width * scale)); const height = Math.max(16, Math.round(full.height * scale));
      const canvas = document.createElement("canvas");
      canvas.width = width; canvas.height = height;
      const context = canvas.getContext("2d");
      if (!context) return null;
      context.drawImage(bitmap, 0, 0, width, height);
      const blob = await toJpeg(canvas, quality);
      if (blob && blob.type === "image/jpeg" && blob.size <= PREVIEW_MAX_SCREENSHOT_BYTES) return { width, height, dataBase64: bytesToBase64(new Uint8Array(await blob.arrayBuffer())) };
    }
    return null;
  } catch { return null; } finally { bitmap.close(); }
}
