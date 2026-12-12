/**
 * Back office step-up: passkey ceremonies, the recovery email code, and the passkey list.
 * Called only from app/api/back-office/route.ts after backOfficeOwner() confirmed an owner sign-in
 * that came through the private entrance.
 *
 * Rules:
 *   - With no passkey yet, the owner unlocks with a code emailed to their owner address, then adds a passkey.
 *   - Once a passkey exists, the passkey is the way in. The emailed code stays as recovery (plus the
 *     authenticator code when two-step sign-in is on) unless BACK_OFFICE_RECOVERY=off; using it emails an alert.
 *   - Adding or removing a passkey needs an unlocked session and emails an alert.
 *   - Every challenge is single use, hashed at rest and short lived; attempts are rate limited.
 */
import "server-only";
import { createHmac, randomBytes, randomInt } from "node:crypto";
import { prisma } from "@/lib/db";
import { allowAttempt } from "@/lib/security/durableRateLimit";
import { sendSupportEmail } from "@/lib/supportAgent/tools.server";
import { checkSecondStep } from "@/lib/auth/mfaSignIn";
import { backOfficeSigningKey, mintStepUpToken, safeEqual, stepUpMinutes, type StepUpMethod } from "./backOfficeKernel";
import { sha256, verifyAssertion, verifyRegistration, type AssertionInput, type RegistrationInput } from "./passkeyKernel";
import { raiseUnlockFloor } from "./unlockFloor.server";
import { alertOwner, auditBackOffice, passkeyRelyingParty, type RequestFacts } from "./backOfficeGate.server";

const CHALLENGE_TTL_MS = 5 * 60 * 1000;
const CODE_TTL_MS = 10 * 60 * 1000;
const CODE_MAX_ATTEMPTS = 5;

export type StepUpError =
  | "not_configured"
  | "rate_limited"
  | "unlock_first"
  | "no_passkey"
  | "challenge_expired"
  | "passkey_rejected"
  | "code_invalid"
  | "authenticator_code_required"
  | "recovery_off"
  | "email_failed"
  | "lock_failed"
  | "not_found";

export type Outcome<T = object> = ({ ok: true } & T) | { ok: false; error: StepUpError };

function valueHash(value: string): string {
  const key = backOfficeSigningKey(process.env);
  return createHmac("sha256", key ?? Buffer.alloc(32)).update(value).digest("base64url");
}

export function recoveryAllowed(): boolean {
  return (process.env.BACK_OFFICE_RECOVERY ?? "").trim().toLowerCase() !== "off";
}

export async function activePasskeys(email: string) {
  return prisma.backOfficePasskey.findMany({ where: { email, revokedAt: null }, orderBy: { createdAt: "asc" }, select: { id: true, credentialId: true, publicKey: true, algorithm: true, signCount: true, label: true, createdAt: true, lastUsedAt: true } });
}

/** Mints the step-up cookie value after a passkey or recovery check. */
export function stepUpToken(email: string, method: StepUpMethod, facts: RequestFacts, nowMs = Date.now()): string | null {
  const key = backOfficeSigningKey(process.env);
  if (!key) return null;
  return mintStepUpToken(key, { email, userAgent: facts.userAgent, method, nowMs, minutes: stepUpMinutes(process.env) });
}

async function storeChallenge(email: string, kind: string, value: string, ttlMs: number) {
  await prisma.backOfficeChallenge.deleteMany({ where: { OR: [{ expiresAt: { lt: new Date() } }, { email, kind, usedAt: null }] } });
  await prisma.backOfficeChallenge.create({ data: { email, kind, valueHash: valueHash(value), expiresAt: new Date(Date.now() + ttlMs) } });
}

/** Marks a challenge used (single use, atomic). True when it existed, was fresh and unused. */
async function consumeChallenge(email: string, kind: string, value: string): Promise<boolean> {
  const r = await prisma.backOfficeChallenge.updateMany({ where: { email, kind, valueHash: valueHash(value), usedAt: null, expiresAt: { gt: new Date() } }, data: { usedAt: new Date() } });
  return r.count === 1;
}

function clientChallenge(clientDataJSON: unknown): string | null {
  if (typeof clientDataJSON !== "string") return null;
  try {
    const parsed = JSON.parse(Buffer.from(clientDataJSON, "base64url").toString("utf8")) as { challenge?: unknown };
    return typeof parsed.challenge === "string" && parsed.challenge.length <= 128 ? parsed.challenge : null;
  } catch {
    return null;
  }
}

export async function passkeyOptions(email: string, purpose: "register" | "authenticate", unlocked: boolean, facts: RequestFacts): Promise<Outcome<{ options: Record<string, unknown> }>> {
  const rp = passkeyRelyingParty();
  if (!rp || !backOfficeSigningKey(process.env)) return { ok: false, error: "not_configured" };
  if (!(await allowAttempt({ scope: "back_office_passkey", max: 30, windowSeconds: 600 }, facts.ip ?? email))) return { ok: false, error: "rate_limited" };
  const keys = await activePasskeys(email);
  if (purpose === "register" && !unlocked) return { ok: false, error: "unlock_first" };
  if (purpose === "authenticate" && keys.length === 0) return { ok: false, error: "no_passkey" };
  const challenge = randomBytes(32).toString("base64url");
  await storeChallenge(email, purpose, challenge, CHALLENGE_TTL_MS);
  const credentials = keys.map((k) => ({ type: "public-key", id: k.credentialId }));
  if (purpose === "register") {
    return {
      ok: true,
      options: {
        challenge,
        rp: { id: rp.rpId, name: "V19 back office" },
        user: { id: sha256(`v19-back-office|${email}`).toString("base64url"), name: email, displayName: email },
        pubKeyCredParams: [{ type: "public-key", alg: -7 }, { type: "public-key", alg: -257 }],
        authenticatorSelection: { userVerification: "required", residentKey: "preferred" },
        excludeCredentials: credentials,
        attestation: "none",
        timeout: CHALLENGE_TTL_MS,
      },
    };
  }
  return { ok: true, options: { challenge, rpId: rp.rpId, allowCredentials: credentials, userVerification: "required", timeout: CHALLENGE_TTL_MS } };
}

export async function finishRegistration(email: string, unlocked: boolean, credential: RegistrationInput, label: string, facts: RequestFacts): Promise<Outcome> {
  const rp = passkeyRelyingParty();
  if (!rp) return { ok: false, error: "not_configured" };
  if (!unlocked) return { ok: false, error: "unlock_first" };
  const challenge = clientChallenge(credential.clientDataJSON);
  if (!challenge || !(await consumeChallenge(email, "register", challenge))) return { ok: false, error: "challenge_expired" };
  const result = verifyRegistration(credential, { challenge, origin: rp.origin, rpId: rp.rpId });
  if (!result.ok) {
    await auditBackOffice("passkey_added", facts, { outcome: "refused", email, error: result.error });
    return { ok: false, error: "passkey_rejected" };
  }
  const cleanLabel = label.replace(/[\u0000-\u001f]/g, "").trim().slice(0, 60) || "Passkey";
  await prisma.backOfficePasskey.create({ data: { email, credentialId: result.credentialId, publicKey: result.publicKey, algorithm: result.algorithm, signCount: result.signCount, label: cleanLabel } });
  await auditBackOffice("passkey_added", facts, { outcome: "ok", email, label: cleanLabel, algorithm: result.algorithm });
  await alertOwner("passkey_added", `Passkey "${cleanLabel}" was added for ${email}.`, facts);
  return { ok: true };
}

export async function finishAuthentication(email: string, credential: AssertionInput, facts: RequestFacts): Promise<Outcome<{ token: string }>> {
  const rp = passkeyRelyingParty();
  if (!rp) return { ok: false, error: "not_configured" };
  if (!(await allowAttempt({ scope: "back_office_passkey", max: 30, windowSeconds: 600 }, facts.ip ?? email))) return { ok: false, error: "rate_limited" };
  const challenge = clientChallenge(credential.clientDataJSON);
  if (!challenge || !(await consumeChallenge(email, "authenticate", challenge))) return { ok: false, error: "challenge_expired" };
  const stored = (await activePasskeys(email)).find((k) => k.credentialId === credential.credentialId);
  const result = stored ? verifyAssertion(credential, stored, { challenge, origin: rp.origin, rpId: rp.rpId }) : ({ ok: false, error: "credential_mismatch" } as const);
  if (!result.ok || !stored) {
    await auditBackOffice("step_up", facts, { outcome: "refused", method: "passkey", email, error: result.ok ? "unknown" : result.error });
    await alertOwner("step_up_failed", `A passkey check for ${email} failed (${result.ok ? "unknown" : result.error}).`, facts);
    return { ok: false, error: "passkey_rejected" };
  }
  await prisma.backOfficePasskey.update({ where: { id: stored.id }, data: { signCount: result.signCount, lastUsedAt: new Date() } });
  const token = stepUpToken(email, "passkey", facts);
  if (!token) return { ok: false, error: "not_configured" };
  await auditBackOffice("step_up", facts, { outcome: "ok", method: "passkey", email, passkey: stored.label });
  return { ok: true, token };
}

export async function sendRecoveryCode(email: string, facts: RequestFacts): Promise<Outcome> {
  if (!backOfficeSigningKey(process.env)) return { ok: false, error: "not_configured" };
  const hasPasskey = (await activePasskeys(email)).length > 0;
  if (hasPasskey && !recoveryAllowed()) return { ok: false, error: "recovery_off" };
  if (!(await allowAttempt({ scope: "back_office_recovery_send", max: 3, windowSeconds: 3600 }, email))) return { ok: false, error: "rate_limited" };
  const code = String(randomInt(0, 100_000_000)).padStart(8, "0");
  await storeChallenge(email, "recovery_code", code, CODE_TTL_MS);
  const sent = await sendSupportEmail({
    to: email,
    subject: "Your V19 back office code",
    text: `Your one-time code for the V19 back office is ${code.slice(0, 4)} ${code.slice(4)}.\n\nIt works once and expires in 10 minutes. If you didn't ask for it, someone signed in as you reached the back office entrance: change your password and check the audit log (back_office.*).`,
  });
  await auditBackOffice("recovery_code", facts, { outcome: sent ? "ok" : "refused", email, reason: sent ? null : "email_failed", hasPasskey });
  if (!sent) return { ok: false, error: "email_failed" };
  if (hasPasskey) await alertOwner("recovery_code_sent", `A recovery code was emailed to ${email} because the passkey was not used.`, facts);
  return { ok: true };
}

export async function finishRecovery(email: string, code: string, authenticatorCode: string | null, facts: RequestFacts): Promise<Outcome<{ token: string }>> {
  if (!backOfficeSigningKey(process.env)) return { ok: false, error: "not_configured" };
  const hasPasskey = (await activePasskeys(email)).length > 0;
  if (hasPasskey && !recoveryAllowed()) return { ok: false, error: "recovery_off" };
  if (!(await allowAttempt({ scope: "back_office_recovery_check", max: 10, windowSeconds: 3600 }, facts.ip ?? email))) return { ok: false, error: "rate_limited" };
  const clean = code.replace(/\D/g, "");
  const open = await prisma.backOfficeChallenge.findFirst({ where: { email, kind: "recovery_code", usedAt: null, expiresAt: { gt: new Date() } }, orderBy: { createdAt: "desc" } });
  if (!open || open.attempts >= CODE_MAX_ATTEMPTS) return { ok: false, error: "challenge_expired" };
  await prisma.backOfficeChallenge.update({ where: { id: open.id }, data: { attempts: { increment: 1 } } });
  const wrongCode = async (): Promise<Outcome<{ token: string }>> => {
    await auditBackOffice("step_up", facts, { outcome: "refused", method: "recovery", email, error: "code_invalid" });
    await alertOwner("step_up_failed", `A wrong back office recovery code was entered for ${email}.`, facts);
    return { ok: false, error: "code_invalid" };
  };
  if (clean.length !== 8 || !safeEqual(open.valueHash, valueHash(clean))) return wrongCode();
  // Once a passkey exists, recovery also needs the authenticator app when two-step sign-in is on.
  // It is checked before the emailed code is spent, so a missing or mistyped authenticator code
  // doesn't cost the owner the email code (tries on one code stay capped at five).
  if (hasPasskey) {
    const user = await prisma.user.findUnique({ where: { email }, select: { id: true, mfaTotpSecret: true, mfaEnabledAt: true, mfaLastStep: true, mfaRecoveryHashes: true } });
    if (user?.mfaEnabledAt) {
      const second = await checkSecondStep(prisma, user, authenticatorCode);
      if (!second.ok) {
        await auditBackOffice("step_up", facts, { outcome: "refused", method: "recovery", email, error: "authenticator_code" });
        return { ok: false, error: "authenticator_code_required" };
      }
    }
  }
  if (!(await consumeChallenge(email, "recovery_code", clean))) return wrongCode();
  const token = stepUpToken(email, "recovery", facts);
  if (!token) return { ok: false, error: "not_configured" };
  await auditBackOffice("step_up", facts, { outcome: "ok", method: "recovery", email, hadPasskey: hasPasskey });
  if (hasPasskey) await alertOwner("recovery_used", `The back office was unlocked for ${email} with an emailed recovery code instead of a passkey.`, facts);
  return { ok: true, token };
}

/**
 * Removes a passkey and ends every unlock made so far, so a browser unlocked with the removed
 * passkey is locked at once. `keep` is the unlock of the browser doing the removing: it gets a
 * fresh one (minted a second ahead, so it sits above the new floor) and stays unlocked.
 */
export async function removePasskey(email: string, id: string, keep: StepUpMethod, facts: RequestFacts): Promise<Outcome<{ token: string | null }>> {
  const r = await prisma.backOfficePasskey.updateMany({ where: { id, email, revokedAt: null }, data: { revokedAt: new Date() } });
  if (r.count !== 1) return { ok: false, error: "not_found" };
  const nowMs = Date.now();
  let othersLocked = true;
  try { await raiseUnlockFloor(email, nowMs); } catch { othersLocked = false; }
  await auditBackOffice("passkey_removed", facts, { outcome: "ok", email, passkeyId: id, othersLocked });
  await alertOwner("passkey_removed", `A passkey was removed for ${email}.${othersLocked ? " Every other browser was locked." : " Other browsers could not be locked; use Lock every browser."}`, facts);
  return { ok: true, token: othersLocked ? stepUpToken(email, keep, facts, nowMs + 1000) : null };
}

/** "Lock every browser": ends every unlock for this owner, this browser included. */
export async function lockEverywhere(email: string, facts: RequestFacts): Promise<Outcome> {
  try {
    await raiseUnlockFloor(email);
  } catch {
    await auditBackOffice("locked_everywhere", facts, { outcome: "refused", email, reason: "not_saved" });
    return { ok: false, error: "lock_failed" };
  }
  await auditBackOffice("locked_everywhere", facts, { outcome: "ok", email });
  await alertOwner("locked_everywhere", `Every browser was locked out of the back office for ${email}. The next visit needs the passkey again.`, facts);
  return { ok: true };
}
