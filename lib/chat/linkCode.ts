/** One-time chat link codes (pure). Readable, unambiguous, 10 characters (~50 bits); only the hash is stored. */
import { createHash, randomInt } from "node:crypto";

const ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"; // no 0/O, 1/I/L
export const LINK_CODE_TTL_MS = 10 * 60 * 1000;

export function newLinkCode(rand: (max: number) => number = randomInt): string {
  let s = "";
  for (let i = 0; i < 10; i++) s += ALPHABET[rand(ALPHABET.length)];
  return `${s.slice(0, 5)}-${s.slice(5)}`;
}
/** Normalizes what a person typed (case, spaces, a missing dash) before hashing. */
export function normalizeLinkCode(raw: string): string | null {
  const s = raw.toUpperCase().replace(/[\s-]/g, "");
  if (s.length !== 10 || [...s].some((c) => !ALPHABET.includes(c))) return null;
  return `${s.slice(0, 5)}-${s.slice(5)}`;
}
export const hashLinkCode = (code: string) => createHash("sha256").update(`v19-chat-link:${code}`).digest("hex");
