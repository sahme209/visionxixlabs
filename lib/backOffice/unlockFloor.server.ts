/**
 * The unlock floor: how "Lock every browser" ends unlocks that are already out there.
 *
 * An unlock is a signed cookie, so on its own it can't be taken back before it expires. The floor
 * is one row per owner holding an expiry second; the server gate refuses any unlock whose expiry
 * is at or below it. Raising the floor to "now + the unlock length" therefore ends every unlock
 * minted up to this second, on every browser, and anything minted afterwards is above it.
 *
 * Stored as a BackOfficeChallenge row of kind "unlock_floor" (no new table): `valueHash` holds the
 * floor in seconds and the row never expires. If the row can't be read the gate treats every
 * unlock as ended (fail closed).
 */
import "server-only";
import { prisma } from "@/lib/db";
import { stepUpMinutes } from "./backOfficeKernel";

const KIND = "unlock_floor";
const NEVER = new Date("2999-01-01T00:00:00Z");

/** The floor in seconds since 1970 (0 when never raised), or "unknown" when it can't be read. */
export async function readUnlockFloor(email: string): Promise<number | "unknown"> {
  try {
    const row = await prisma.backOfficeChallenge.findFirst({ where: { email, kind: KIND }, orderBy: { createdAt: "desc" }, select: { valueHash: true } });
    if (!row) return 0;
    const n = Number(row.valueHash);
    return Number.isSafeInteger(n) && n >= 0 ? n : "unknown";
  } catch {
    return "unknown";
  }
}

/** Ends every unlock minted for this owner up to now. Returns the new floor. Throws when it can't be saved. */
export async function raiseUnlockFloor(email: string, nowMs = Date.now()): Promise<number> {
  const floor = Math.floor(nowMs / 1000) + stepUpMinutes(process.env) * 60;
  await prisma.$transaction([
    prisma.backOfficeChallenge.deleteMany({ where: { email, kind: KIND } }),
    prisma.backOfficeChallenge.create({ data: { email, kind: KIND, valueHash: String(floor), expiresAt: NEVER } }),
  ]);
  return floor;
}
