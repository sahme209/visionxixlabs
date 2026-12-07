import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { backOfficeRequestLock } from "@/lib/backOffice/backOfficeGate.server";

export interface AdminUser {
  uid: string;
  email?: string;
}

const ADMIN_EMAILS = (process.env.ADMIN_EMAILS ?? "")
  .split(",")
  .map((e) => e.trim().toLowerCase())
  .filter(Boolean);

export function isAdminEmail(email: string | null | undefined): boolean {
  if (!email) return false;
  return ADMIN_EMAILS.length > 0 && ADMIN_EMAILS.includes(email.toLowerCase());
}

/**
 * Admin API gate. First the signed-in owner (ADMIN_EMAILS), then the back office lock
 * (lib/backOffice): private entrance, optional IP allowlist and a fresh passkey unlock. An owner
 * without the lock gets an ordinary 404, so the route reveals nothing more.
 */
export async function requireAdmin(
  req: NextRequest
): Promise<{ user: AdminUser } | { error: NextResponse }> {
  const session = await getServerSession(authOptions);
  if (!session?.user?.email) {
    return {
      error: NextResponse.json({ error: "Unauthorized. Please sign in." }, { status: 401 }),
    };
  }
  if (!isAdminEmail(session.user.email)) {
    return {
      error: NextResponse.json({ error: "Access denied. Admin required." }, { status: 403 }),
    };
  }
  const lock = await backOfficeRequestLock(req, session.user.email, `api:${req.nextUrl?.pathname ?? "admin"}`);
  if (!lock.ok) {
    return lock.reason === "rate_limited"
      ? { error: NextResponse.json({ error: "Too many requests." }, { status: 429 }) }
      : { error: NextResponse.json({ error: "Not found." }, { status: 404 }) };
  }
  return {
    user: {
      uid: (session.user as { id?: string }).id ?? session.user.email,
      email: session.user.email,
    },
  };
}
