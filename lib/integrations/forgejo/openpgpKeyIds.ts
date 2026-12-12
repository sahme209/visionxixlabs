import { createHash } from "node:crypto";

/**
 * Key IDs (16 upper-case hex characters) of every public key and subkey in an ASCII-armored
 * OpenPGP key block, read from the packets themselves. Used to recognise the server's own
 * signing key in a signature check ("Gitea / E19FBC29CEEF159F"). Returns [] for anything it
 * can't read; never throws.
 */
export function armoredKeyIds(armored: string): string[] {
  const bytes = dearmor(armored);
  if (!bytes) return [];
  const ids: string[] = [];
  let at = 0;
  while (at < bytes.length) {
    const head = bytes[at]!;
    if ((head & 0x80) === 0) break;
    let tag: number;
    let length: number;
    let start: number;
    if (head & 0x40) {
      tag = head & 0x3f;
      const first = bytes[at + 1];
      if (first === undefined) break;
      if (first < 192) { length = first; start = at + 2; }
      else if (first < 224) { length = ((first - 192) << 8) + (bytes[at + 2] ?? 0) + 192; start = at + 3; }
      else if (first === 255) { length = readUint32(bytes, at + 2); start = at + 6; }
      else break; // partial lengths never occur in key packets
    } else {
      tag = (head >> 2) & 0x0f;
      const kind = head & 0x03;
      if (kind === 0) { length = bytes[at + 1] ?? 0; start = at + 2; }
      else if (kind === 1) { length = ((bytes[at + 1] ?? 0) << 8) | (bytes[at + 2] ?? 0); start = at + 3; }
      else if (kind === 2) { length = readUint32(bytes, at + 1); start = at + 5; }
      else break;
    }
    const end = start + length;
    if (length < 0 || end > bytes.length) break;
    if (tag === 6 || tag === 14) {
      const id = keyId(bytes.subarray(start, end));
      if (id) ids.push(id);
    }
    at = end;
  }
  return [...new Set(ids)];
}

/** The key ID a signature check names at its end ("name / 4C26D004EE7C2182"), or null. */
export function reasonKeyId(reason: string): string | null {
  const match = /([0-9A-Fa-f]{16})\s*$/.exec(reason.trim());
  return match ? match[1]!.toUpperCase() : null;
}

function keyId(body: Uint8Array): string | null {
  const version = body[0];
  if (version === 4) {
    const hash = createHash("sha1").update(Uint8Array.of(0x99, (body.length >> 8) & 0xff, body.length & 0xff)).update(body).digest();
    return hash.subarray(12, 20).toString("hex").toUpperCase();
  }
  if (version === 5 || version === 6) {
    const prefix = Uint8Array.of(version === 5 ? 0x9a : 0x9b, (body.length >>> 24) & 0xff, (body.length >> 16) & 0xff, (body.length >> 8) & 0xff, body.length & 0xff);
    const hash = createHash("sha256").update(prefix).update(body).digest();
    return hash.subarray(0, 8).toString("hex").toUpperCase();
  }
  return null;
}

function readUint32(bytes: Uint8Array, at: number): number {
  return (((bytes[at] ?? 0) << 24) >>> 0) + ((bytes[at + 1] ?? 0) << 16) + ((bytes[at + 2] ?? 0) << 8) + (bytes[at + 3] ?? 0);
}

function dearmor(text: string): Uint8Array | null {
  const lines = text.replace(/\r/g, "").split("\n");
  const begin = lines.findIndex((line) => /^-----BEGIN PGP PUBLIC KEY BLOCK-----/.test(line.trim()));
  if (begin < 0) return null;
  let i = begin + 1;
  // Armor headers ("Comment: …") end at the first blank line.
  while (i < lines.length && lines[i]!.trim() !== "" && /^[A-Za-z-]+: /.test(lines[i]!)) i++;
  const body: string[] = [];
  for (; i < lines.length; i++) {
    const line = lines[i]!.trim();
    if (line.startsWith("-----END")) break;
    if (line === "" ) continue;
    if (line.startsWith("=") && line.length <= 5) break; // CRC-24 checksum line
    if (!/^[A-Za-z0-9+/=]+$/.test(line)) return null;
    body.push(line);
  }
  if (body.length === 0) return null;
  const bytes = Buffer.from(body.join(""), "base64");
  return bytes.length > 0 ? new Uint8Array(bytes) : null;
}
