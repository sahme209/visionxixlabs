/** Platform-admin guard for publishing status incidents: a signed-in session whose email is in ADMIN_EMAILS. */
import "server-only";
import { NextResponse, type NextRequest } from "next/server";
import { currentContext } from "@/lib/auth/currentContext";
import { isAdminEmail } from "@/lib/admin/auth";
import { isSameOriginRequest } from "@/lib/auth/requestOrigin";

export async function statusAdmin(req: NextRequest): Promise<{ userId: string } | NextResponse> {
  if (req.method !== "GET" && !isSameOriginRequest(req)) return NextResponse.json({ ok: false, error: "invalid_request_origin" }, { status: 403 });
  const ctx = await currentContext();
  if (!ctx.isAuthenticated || !ctx.userId) return NextResponse.json({ ok: false, error: "auth_required" }, { status: 401 });
  if (!isAdminEmail(ctx.email)) return NextResponse.json({ ok: false, error: "platform_admin_required" }, { status: 403 });
  return { userId: String(ctx.userId) };
}
