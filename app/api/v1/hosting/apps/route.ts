/**
 * GET /api/v1/hosting/apps — every V19 Hosting app in the workspace with its environments, their address and the
 * release live in each (what `vxl host apps` prints).
 *
 * Auth: Bearer API key with `hosting:read`. Read-only; never variable values or secrets.
 */
import { NextResponse, type NextRequest } from "next/server";
import { changeApiAuth, noStore } from "@/lib/changes/apiAuth";
import { listHostingApps } from "@/lib/hosting/hostingApiStore";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(req: NextRequest): Promise<NextResponse> {
  const auth = await changeApiAuth(req, "hosting:read", "GET /api/v1/hosting/apps");
  if (auth instanceof NextResponse) return auth;
  try {
    return NextResponse.json({ ok: true, data: { apps: await listHostingApps(auth.organizationId) } }, { headers: noStore });
  } catch {
    return NextResponse.json({ ok: false, error: "hosting_unavailable" }, { status: 503, headers: noStore });
  }
}
