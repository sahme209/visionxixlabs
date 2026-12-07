/** Platform-admin guard for publishing status incidents: the back office lock (owner in ADMIN_EMAILS + passkey). */
import "server-only";
import { NextResponse, type NextRequest } from "next/server";
import { currentContext } from "@/lib/auth/currentContext";
import { backOfficeAccess } from "@/lib/backOffice/backOfficeGate.server";
import { isSameOriginRequest } from "@/lib/auth/requestOrigin";

export async function statusAdmin(req: NextRequest): Promise<{ userId: string } | NextResponse> {
  if (req.method !== "GET" && !isSameOriginRequest(req)) return NextResponse.json({ ok: false, error: "invalid_request_origin" }, { status: 403 });
  const ctx = await currentContext();
  if (!ctx.isAuthenticated || !ctx.userId) return NextResponse.json({ ok: false, error: "auth_required" }, { status: 401 });
  // Back office lock: owner, private entrance, fresh passkey unlock. Anyone else sees 404.
  const access = await backOfficeAccess(`api:${req.nextUrl?.pathname ?? "status-admin"}`);
  if (!access.ok) return NextResponse.json({ ok: false, error: "not_found" }, { status: 404 });
  return { userId: String(ctx.userId) };
}
