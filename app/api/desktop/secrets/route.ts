/**
 * GET /api/desktop/secrets — V19 Secrets in the desktop app (Deployments → Secrets): every secret's version,
 * rotation, waiting changes and which deployments, apps, batch flows and test jobs still run an older version.
 * Same reader as the cockpit (lib/secrets/secretsHttp.ts). Values are never returned; setting and restoring
 * values happens in the cockpit's Secrets page. Desktop sessions only.
 */
import { NextResponse, type NextRequest } from "next/server";
import { resolveRequestDesktopSession } from "@/lib/desktop/resolveRequestDesktopSession";
import { isWorkspaceAdminRole } from "@/lib/desktop/desktopAuthorization";
import { readSecretsHttp, type SecretsHttpOut } from "@/lib/secrets/secretsHttp";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const noStore = { "Cache-Control": "private, no-store" };
const send = (o: SecretsHttpOut) => NextResponse.json(o.body, { status: o.status, headers: noStore });

export async function GET(request: NextRequest): Promise<NextResponse> {
  const p = await resolveRequestDesktopSession(request, { requiredScope: "pipeline:read", route: "GET /api/desktop/secrets", allowApiKey: false });
  if (!p || !p.role) return send({ status: 401, body: { ok: false, error: "desktop_session_required" } });
  return send(await readSecretsHttp({ organizationId: p.organizationId, userId: p.userId, canManage: isWorkspaceAdminRole(p.role) }));
}
