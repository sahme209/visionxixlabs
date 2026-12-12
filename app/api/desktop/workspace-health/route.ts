/**
 * GET /api/desktop/workspace-health   Workspace health for desktop Settings → Audit: one line per enterprise
 *                                     check (lib/security/workspaceHealth.ts), each opening its cockpit page.
 *                                     Owners and admins only, desktop sessions only. Read-only; an area that
 *                                     can't be read is "Not known right now", never clear.
 */
import { NextResponse, type NextRequest } from "next/server";
import { resolveRequestDesktopSession } from "@/lib/desktop/resolveRequestDesktopSession";
import { isWorkspaceAdminRole } from "@/lib/desktop/desktopAuthorization";
import { readWorkspaceHealth } from "@/lib/security/workspaceHealthRead";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const noStore = { "Cache-Control": "private, no-store" };
const fail = (error: string, status: number) => NextResponse.json({ ok: false, error }, { status, headers: noStore });

export async function GET(request: NextRequest): Promise<NextResponse> {
  const session = await resolveRequestDesktopSession(request, { requiredScope: "release_gate:read", route: "GET /api/desktop/workspace-health", allowApiKey: false });
  if (!session) return fail("desktop_session_required", 401);
  if (!isWorkspaceAdminRole(session.role)) return fail("workspace_owner_or_admin_required", 403);
  try {
    const scene = await readWorkspaceHealth(String(session.organizationId));
    return NextResponse.json({ ok: true, data: { scene } }, { headers: noStore });
  } catch {
    return fail("workspace_health_unavailable", 503);
  }
}
