import { gunzipSync } from "node:zlib";

/**
 * Reads a repository snapshot (`git archive` .tar.gz from the server) into
 * text files for code search. Pure apart from zlib; bounded everywhere:
 * unpacked size, per-file size and file count. Binary files (a NUL byte in
 * the first 8 KB) and symlinks are skipped. The archive's top folder
 * ("repo/") is removed from every path.
 */

export const MAX_UNPACKED_BYTES = 80 * 1024 * 1024;
export const MAX_SEARCH_FILE_BYTES = 512 * 1024;
export const MAX_ARCHIVE_FILES = 20_000;

export interface ArchiveFile { path: string; text: string }
export interface ArchiveContents {
  files: ArchiveFile[];
  skipped: { binary: number; large: number };
  /** True when limits stopped reading before the end. */
  truncated: boolean;
}

function field(block: Uint8Array, start: number, length: number): string {
  let end = start;
  while (end < start + length && block[end] !== 0) end += 1;
  return new TextDecoder("utf-8", { fatal: false }).decode(block.subarray(start, end));
}

function octal(block: Uint8Array, start: number, length: number): number {
  const text = field(block, start, length).trim();
  if (!text) return 0;
  // Base-256 sizes (first byte 0x80) only appear past 8 GB; refuse them.
  if (block[start] & 0x80) return Number.NaN;
  return /^[0-7]+$/.test(text) ? Number.parseInt(text, 8) : Number.NaN;
}

/** Pax records: "<len> key=value\n". Only `path` matters here. */
function paxPath(data: Uint8Array): string | null {
  const text = new TextDecoder("utf-8", { fatal: false }).decode(data);
  let at = 0;
  while (at < text.length) {
    const space = text.indexOf(" ", at);
    if (space < 0) break;
    const length = Number.parseInt(text.slice(at, space), 10);
    if (!Number.isFinite(length) || length <= 0) break;
    const record = text.slice(space + 1, at + length - 1);
    const eq = record.indexOf("=");
    if (eq > 0 && record.slice(0, eq) === "path") return record.slice(eq + 1);
    at += length;
  }
  return null;
}

function stripTop(path: string): string {
  const clean = path.replace(/^\.\//, "");
  const slash = clean.indexOf("/");
  return slash >= 0 ? clean.slice(slash + 1) : "";
}

function isBinary(bytes: Uint8Array): boolean {
  const end = Math.min(bytes.length, 8000);
  for (let i = 0; i < end; i += 1) if (bytes[i] === 0) return true;
  return false;
}

export function readTarGz(gz: Uint8Array, limits: { maxUnpacked?: number; maxFileBytes?: number; maxFiles?: number } = {}): ArchiveContents {
  const maxUnpacked = limits.maxUnpacked ?? MAX_UNPACKED_BYTES;
  let tar: Uint8Array;
  try {
    tar = new Uint8Array(gunzipSync(gz, { maxOutputLength: maxUnpacked }));
  } catch (error) {
    if (error instanceof RangeError || (error as { code?: string })?.code === "ERR_BUFFER_TOO_LARGE") throw new Error("archive_too_large");
    throw new Error("archive_unreadable");
  }
  return readTar(tar, limits);
}

export function readTar(tar: Uint8Array, limits: { maxFileBytes?: number; maxFiles?: number } = {}, truncated = false): ArchiveContents {
  const maxFileBytes = limits.maxFileBytes ?? MAX_SEARCH_FILE_BYTES;
  const maxFiles = limits.maxFiles ?? MAX_ARCHIVE_FILES;
  const files: ArchiveFile[] = [];
  const skipped = { binary: 0, large: 0 };
  const decoder = new TextDecoder("utf-8", { fatal: false });
  let offset = 0;
  let longName: string | null = null;

  while (offset + 512 <= tar.length) {
    const header = tar.subarray(offset, offset + 512);
    if (header.every((byte) => byte === 0)) break;
    const size = octal(header, 124, 12);
    if (!Number.isFinite(size) || size < 0) return { files, skipped, truncated: true };
    const type = String.fromCharCode(header[156] || 48);
    const dataStart = offset + 512;
    const dataEnd = dataStart + size;
    if (dataEnd > tar.length) return { files, skipped, truncated: true };
    const data = tar.subarray(dataStart, dataEnd);
    offset = dataStart + Math.ceil(size / 512) * 512;

    if (type === "x") { longName = paxPath(data); continue; }
    if (type === "L") { longName = field(data, 0, data.length); continue; }
    if (type === "g") continue;
    const name = longName ?? (() => {
      const prefix = field(header, 345, 155);
      const base = field(header, 0, 100);
      return prefix ? `${prefix}/${base}` : base;
    })();
    longName = null;
    if (type !== "0" && type !== "7") continue;
    const path = stripTop(name);
    if (!path || path.split("/").some((part) => part === ".." || part === "")) continue;
    if (files.length >= maxFiles) { truncated = true; break; }
    if (size > maxFileBytes) { skipped.large += 1; continue; }
    if (isBinary(data)) { skipped.binary += 1; continue; }
    files.push({ path, text: decoder.decode(data) });
  }
  return { files, skipped, truncated };
}
