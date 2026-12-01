/**
 * Two-step sign-in for your own password account.
 * GET: whether it's on, and how many recovery codes are left.
 * POST { action: "start" }: a new authenticator key (not active until confirmed).
 * POST { action: "confirm", code }: turn it on with a code from the app; returns ten recovery codes, once.
 * POST { action: "disable", code }: turn it off; needs a current code or a recovery code.
 */
import { NextResponse, type NextRequest } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { isSameOriginRequest } from "@/lib/auth/requestOrigin";
import { prisma } from "@/lib/db";
import { checkSecondStep, type MfaDb } from "@/lib/auth/mfaSignIn";
import { decryptField, encryptField, isEncryptionConfigured } from "@/lib/security/fieldEncryption";
import { newRecoveryCodes, newTotpSecret, otpauthUri, verifyTotp } from "@/lib/security/totp";
import { record as recordAudit } from "@/lib/audit/secureAudit";
import { id as idFactory, newCorrelationId } from "@/lib/domain/ids";
import { deriveWorkspaceIdFromEmail } from "@/lib/auth/workspaceId";
import { allowAttempt } from "@/lib/security/durableRateLimit";

export const dynamic = "force-dynamic";
const noStore = { "Cache-Control": "private, no-store" };
const fail = (error: string, status: number) => NextResponse.json({ ok: false, error }, { status, headers: noStore });
const SELECT = { id: true, email: true, passwordHash: true, mfaTotpSecret: true, mfaEnabledAt: true, mfaLastStep: true, mfaRecoveryHashes: true } as const;
const MFA_LIMIT = { scope: "mfa-setup", max: 10, windowSeconds: 15 * 60 } as const;

async function me() {
  const session = await getServerSession(authOptions);
  const id = (session?.user as { id?: string } | undefined)?.id;
  return id ? prisma.user.findUnique({ where: { id }, select: SELECT }) : null;
}

async function audit(user: { id: string; email: string }, action: "auth.mfa_enabled" | "auth.mfa_disabled") {
  await recordAudit({ organizationId: idFactory.organization(deriveWorkspaceIdFromEmail(user.email)), actorUserId: idFactory.user(user.id), actorKind: "user", action, outcome: "success", entityRef: `user:${user.email.toLowerCase()}`, correlationId: newCorrelationId(), source: "live", detail: { kind: action } }).catch(() => undefined);
}

export async function GET(): Promise<NextResponse> {
  const user = await me().catch(() => undefined);
  if (user === undefined) return fail("mfa_unavailable", 503);
  if (!user) return fail("sign_in_required", 401);
  return NextResponse.json({ ok: true, data: { enabled: Boolean(user.mfaEnabledAt), recoveryCodesLeft: user.mfaRecoveryHashes.length, passwordAccount: Boolean(user.passwordHash) } }, { headers: noStore });
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  if (!isSameOriginRequest(request)) return fail("cross_origin_refused", 403);
  const user = await me().catch(() => undefined);
  if (user === undefined) return fail("mfa_unavailable", 503);
  if (!user) return fail("sign_in_required", 401);
  if (!user.passwordHash) return fail("not_a_password_account", 409);
  if (!(await allowAttempt(MFA_LIMIT, user.id))) return fail("too_many_attempts", 429);
  const body = await request.json().catch(() => null) as { action?: unknown; code?: unknown } | null;
  const code = typeof body?.code === "string" ? body.code : "";
  try {
    if (body?.action === "start") {
      if (user.mfaEnabledAt) return fail("mfa_already_enabled", 409);
      // The key is stored encrypted at rest; refuse rather than keep it in plain text.
      if (process.env.NODE_ENV === "production" && !isEncryptionConfigured()) return fail("mfa_unavailable", 503);
      const secret = newTotpSecret();
      await prisma.user.update({ where: { id: user.id }, data: { mfaTotpSecret: encryptField(secret), mfaLastStep: null } });
      return NextResponse.json({ ok: true, data: { secret, otpauthUri: otpauthUri(secret, user.email) } }, { headers: noStore });
    }
    if (body?.action === "confirm") {
      if (user.mfaEnabledAt) return fail("mfa_already_enabled", 409);
      if (!user.mfaTotpSecret) return fail("mfa_not_started", 409);
      const step = verifyTotp(decryptField(user.mfaTotpSecret), code, Date.now());
      if (step === null) return fail("mfa_code_invalid", 400);
      const recovery = newRecoveryCodes();
      await prisma.user.update({ where: { id: user.id }, data: { mfaEnabledAt: new Date(), mfaLastStep: step, mfaRecoveryHashes: recovery.hashes } });
      await audit(user, "auth.mfa_enabled");
      return NextResponse.json({ ok: true, data: { enabled: true, recoveryCodes: recovery.codes } }, { headers: noStore });
    }
    if (body?.action === "disable") {
      if (!user.mfaEnabledAt) return fail("mfa_not_enabled", 409);
      const check = await checkSecondStep(prisma as unknown as MfaDb, user, code);
      if (!check.ok) return fail("mfa_code_invalid", 400);
      await prisma.user.update({ where: { id: user.id }, data: { mfaEnabledAt: null, mfaTotpSecret: null, mfaLastStep: null, mfaRecoveryHashes: [] } });
      await audit(user, "auth.mfa_disabled");
      return NextResponse.json({ ok: true, data: { enabled: false } }, { headers: noStore });
    }
    return fail("invalid_payload", 400);
  } catch {
    return fail("mfa_unavailable", 503);
  }
}
