/**
 * POST /api/auth/password-reset — emails a one-use reset link to a password account.
 * Same neutral response for every address (unknown, OAuth-only, unverified or real),
 * rate-limited per address and source. The link goes only to the stored account email.
 */
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { checkRateLimit } from "@/lib/rateLimit";
import { VERIFICATION_EMAIL_LIMIT, allowAttempt } from "@/lib/security/durableRateLimit";
import { issuePasswordResetToken, supportTokenSecret } from "@/lib/supportAgent/tokens";
import { sendPasswordResetEmail } from "@/lib/supportAgent/tools.server";
import { logAudit } from "@/lib/security/auditLog";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(request: NextRequest) {
  const body = (await request.json().catch(() => null)) as { email?: unknown } | null;
  const email = typeof body?.email === "string" ? body.email.trim().toLowerCase() : "";
  const ip = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "unknown";
  if (!email || email.length > 254 || !checkRateLimit(`password-reset:${ip}:${email}`) || !(await allowAttempt(VERIFICATION_EMAIL_LIMIT, `reset:${email}`))) {
    return NextResponse.json({ ok: true });
  }
  const secret = supportTokenSecret();
  if (!secret) return NextResponse.json({ ok: false, error: "reset_unavailable" }, { status: 503 });
  try {
    const user = await prisma.user.findUnique({ where: { email }, select: { id: true, email: true, passwordHash: true } });
    if (user?.passwordHash) {
      const delivered = await sendPasswordResetEmail(user.email, issuePasswordResetToken(secret, { id: user.id, passwordHash: user.passwordHash }));
      await logAudit({ action: "password_reset_requested", actor: "user", metadata: { userId: user.id, delivered } });
    }
  } catch {
    console.error("[password reset] request_unavailable");
  }
  return NextResponse.json({ ok: true });
}
