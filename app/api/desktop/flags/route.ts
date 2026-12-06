/**
 * GET/POST /api/desktop/flags — V19 Flags in the desktop app (Changes → Flags), with the same rules as the
 * cockpit's Flags page (lib/flags/v19/flagsHttp.ts). Desktop sessions only.
 *   GET   every flag, what each environment serves and the change in flight (any member)
 *   POST  { action: "flip" | "cancel", ... } — owners, admins and operators whose session can deploy; every
 *         flip passes the environment's freezes, change windows, approvals and staged rollout. Creating flags
 *         is setup and stays in the cockpit.
 */
import { NextResponse, type NextRequest } from "next/server";
import { resolveRequestDesktopSession } from "@/lib/desktop/resolveRequestDesktopSession";
import { canChangeFlags, readFlagsHttp, writeFlagsHttp, type FlagsHttpOut } from "@/lib/flags/v19/flagsHttp";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const noStore = { "Cache-Control": "private, no-store" };
const send = (o: FlagsHttpOut) => NextResponse.json(o.body, { status: o.status, headers: noStore });

export async function GET(request: NextRequest): Promise<NextResponse> {
  const p = await resolveRequestDesktopSession(request, { requiredScope: "release_gate:read", route: "GET /api/desktop/flags", allowApiKey: false });
  if (!p || !p.role) return send({ status: 401, body: { ok: false, error: "desktop_session_required" } });
  return send(await readFlagsHttp({ organizationId: p.organizationId, userId: p.userId, canChange: canChangeFlags([p.role]) && p.capabilities.includes("deploy:execute") }));
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  const p = await resolveRequestDesktopSession(request, { requiredScope: "pipeline:trigger", requiredCapability: "deploy:execute", requireWorkspaceMembership: true, route: "POST /api/desktop/flags", allowApiKey: false });
  if (!p || !p.role) return send({ status: 401, body: { ok: false, error: "desktop_session_required" } });
  const body = await request.json().catch(() => null) as Record<string, unknown> | null;
  if (body?.action !== "flip" && body?.action !== "cancel") return send({ status: 422, body: { ok: false, error: "action_invalid" } });
  return send(await writeFlagsHttp({ organizationId: p.organizationId, userId: p.userId, canChange: canChangeFlags([p.role]) }, body));
}
