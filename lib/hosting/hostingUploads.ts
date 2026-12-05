/**
 * V19 Hosting CLI deploys (pure): `vxl host deploy` uploads a folder as a gzip'd tar; V19 builds it on the app's
 * preview server and gives that deployment its own HTTPS address. No I/O here.
 */
import { createHash } from "node:crypto";
import { gunzipSync } from "node:zlib";

/** Compressed upload limit. The unpacked folder may be up to MAX_UPLOAD_UNPACKED_BYTES. */
export const MAX_UPLOAD_BYTES = 50 * 1024 * 1024;
export const MAX_UPLOAD_UNPACKED_BYTES = 200 * 1024 * 1024;
/** Folder deployments kept running per app; older ones are removed from the server. */
export const UPLOADS_KEPT_PER_APP = 5;

/** Slot of a folder deployment: "<app>-u-<7 characters of its id>", within the 48-character slot limit. */
export function uploadSlot(appSlug: string, uploadId: string): string {
  const tag = uploadId.toLowerCase().replace(/[^a-z0-9]/g, "").slice(-7).padStart(7, "0");
  return `${appSlug.slice(0, 38).replace(/-+$/, "")}-u-${tag}`;
}

export type UploadCheck = { ok: true; sha256: string; unpackedBytes: number } | { ok: false; error: "upload_empty" | "upload_too_large" | "upload_not_gzip" | "upload_not_tar" };

/**
 * Check an uploaded archive: gzip, a tar inside (ustar magic in the first header), unpacked size within limits.
 * Paths are checked again when the server builds (Docker refuses entries outside the build context).
 */
export function checkUpload(gz: Buffer): UploadCheck {
  if (gz.length === 0) return { ok: false, error: "upload_empty" };
  if (gz.length > MAX_UPLOAD_BYTES) return { ok: false, error: "upload_too_large" };
  if (gz[0] !== 0x1f || gz[1] !== 0x8b) return { ok: false, error: "upload_not_gzip" };
  let tar: Buffer;
  try { tar = gunzipSync(gz, { maxOutputLength: MAX_UPLOAD_UNPACKED_BYTES }); } catch (e) {
    return { ok: false, error: /maxOutputLength|buffer/i.test(String((e as Error).message)) ? "upload_too_large" : "upload_not_gzip" };
  }
  if (tar.length < 512 || tar.subarray(257, 262).toString("latin1") !== "ustar") return { ok: false, error: "upload_not_tar" };
  return { ok: true, sha256: createHash("sha256").update(gz).digest("hex"), unpackedBytes: tar.length };
}

/** Which folder deployments to remove so only the newest `keep` live ones stay. Input newest first. */
export function uploadsToRetire<T extends { id: string; removedAt: Date | null }>(newestFirst: readonly T[], keep = UPLOADS_KEPT_PER_APP): T[] {
  return newestFirst.filter((r) => !r.removedAt).slice(keep);
}

/** A short label for a folder deployment: its message, or the first 12 characters of its content hash. */
export function uploadLabel(message: string | null, sha256: string): string {
  return message?.trim() ? message.trim().slice(0, 120) : `folder ${sha256.slice(0, 12)}`;
}

/** The deploy message the CLI may send (header X-V19-Message): printable, at most 120 characters. */
export function cleanUploadMessage(raw: string | null): string | null {
  if (!raw) return null;
  const text = raw.replace(/[^\x20-\x7E]/g, " ").replace(/\s+/g, " ").trim().slice(0, 120);
  return text || null;
}
