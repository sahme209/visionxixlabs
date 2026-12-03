/**
 * POST /api/auth/password-reset/confirm — sets a new password from a reset link.
 * The token is bound to the current password hash, so it works once: setting the new
 * password invalidates it and every older link. A successful reset also marks the email
 * verified, since the link proved control of the mailbox.
 */
import { NextRequest, NextResponse } from "next/server";
import { hash } from "bcryptjs";
import { prisma } from "@/lib/db";
import { checkRateLimit } from "@/lib/rateLimit";
import { resetTokenUserId, supportTokenSecret, verifyPasswordResetToken } from "@/lib/supportAgent/tokens";
import { logAudit } from "@/lib/security/auditLog";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(request: NextRequest) {
  const ip = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "unknown";
  if (!checkRateLimit(`password-reset-confirm:${ip}`)) return NextResponse.json({ ok: false, error: "rate_limited" }, { status: 429 });
  const body = (await request.json().catch(() => null)) as { token?: unknown; password?: unknown } | null;
  const password = typeof body?.password === "string" ? body.password : "";
  if (password.length < 12 || password.length > 128) return NextResponse.json({ ok: false, error: "password_length" }, { status: 400 });
  const secret = supportTokenSecret();
  const userId = resetTokenUserId(body?.token);
  if (!secret || !userId) return NextResponse.json({ ok: false, error: "invalid_or_expired" }, { status: 400 });
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { id: true, passwordHash: true, emailVerifiedAt: true } });
  const verified = verifyPasswordResetToken(secret, body?.token, () => (user ? { passwordHash: user.passwordHash } : null));
  if (!verified || !user?.passwordHash) return NextResponse.json({ ok: false, error: "invalid_or_expired" }, { status: 400 });
  const passwordHash = await hash(password, 12);
  const updated = await prisma.user.updateMany({ where: { id: user.id, passwordHash: user.passwordHash }, data: { passwordHash, ...(user.emailVerifiedAt ? {} : { emailVerifiedAt: new Date() }) } });
  if (updated.count !== 1) return NextResponse.json({ ok: false, error: "invalid_or_expired" }, { status: 400 });
  await logAudit({ action: "password_reset_completed", actor: "user", metadata: { userId: user.id } });
  return NextResponse.json({ ok: true });
}
