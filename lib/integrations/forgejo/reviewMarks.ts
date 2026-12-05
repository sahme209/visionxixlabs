import type { DiffFile } from "./unifiedDiff";

/** Where a browser keeps a pull request's "Viewed" marks. */
export function viewedStorageKey(repository: string, number: number): string {
  return `v19.code.viewed.${repository.toLowerCase()}#${number}`;
}

/**
 * A short fingerprint of one file's diff (FNV-1a over its lines). A "Viewed"
 * mark only counts while the fingerprint matches, so new changes to a file
 * un-view it.
 */
export function diffFileDigest(file: DiffFile): string {
  let hash = 0x811c9dc5;
  const feed = (text: string) => {
    for (let i = 0; i < text.length; i += 1) { hash ^= text.charCodeAt(i); hash = Math.imul(hash, 0x01000193) >>> 0; }
  };
  feed(`${file.previousPath ?? ""}>${file.path}|${file.status}|${file.binary ? 1 : 0}`);
  for (const hunk of file.hunks) for (const line of hunk.lines) feed(`\n${line.kind}${line.text}`);
  return hash.toString(16).padStart(8, "0");
}
