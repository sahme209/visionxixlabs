/**
 * The second step of a password sign-in. With two-step sign-in on, a correct password alone is not
 * enough: the person also gives the current code from their authenticator app, or one unused
 * recovery code (which is then used up). Each code works once.
 */
import { decryptField } from "@/lib/security/fieldEncryption";
import { hashRecoveryCode, verifyTotp } from "@/lib/security/totp";

export type MfaCheck = { ok: true; method: "none" | "totp" | "recovery" } | { ok: false; error: "MfaCodeRequired" | "MfaCodeInvalid" };

export interface MfaUserRow { id: string; mfaTotpSecret: string | null; mfaEnabledAt: Date | null; mfaLastStep: number | null; mfaRecoveryHashes: string[] }
export interface MfaDb {
  user: { updateMany(args: { where: Record<string, unknown>; data: Record<string, unknown> }): Promise<{ count: number }> };
}

export async function checkSecondStep(db: MfaDb, user: MfaUserRow, code: string | null | undefined, nowMs = Date.now()): Promise<MfaCheck> {
  if (!user.mfaEnabledAt || !user.mfaTotpSecret) return { ok: true, method: "none" };
  const given = (code ?? "").trim();
  if (!given) return { ok: false, error: "MfaCodeRequired" };
  let secret: string;
  try { secret = decryptField(user.mfaTotpSecret); } catch { return { ok: false, error: "MfaCodeInvalid" }; }
  const step = verifyTotp(secret, given, nowMs, user.mfaLastStep);
  if (step !== null) {
    // Compare-and-set on the last step, so two sign-ins racing with the same code can't both win.
    const r = await db.user.updateMany({ where: { id: user.id, mfaLastStep: user.mfaLastStep }, data: { mfaLastStep: step } });
    return r.count === 1 ? { ok: true, method: "totp" } : { ok: false, error: "MfaCodeInvalid" };
  }
  const hash = hashRecoveryCode(given);
  if (user.mfaRecoveryHashes.includes(hash)) {
    const r = await db.user.updateMany({ where: { id: user.id, mfaRecoveryHashes: { has: hash } }, data: { mfaRecoveryHashes: user.mfaRecoveryHashes.filter((h) => h !== hash) } });
    return r.count === 1 ? { ok: true, method: "recovery" } : { ok: false, error: "MfaCodeInvalid" };
  }
  return { ok: false, error: "MfaCodeInvalid" };
}
