/**
 * GET/POST /api/desktop/setup-assist — "Let the Agent set this up" for desktop forms, with the same
 * rules as the cockpit (lib/setupAssist/setupAssistHttp.ts). Desktop sessions only.
 */
import { NextResponse, type NextRequest } from "next/server";
import { resolveRequestDesktopSession } from "@/lib/desktop/resolveRequestDesktopSession";
import { readSetupAssist, writeSetupAssist, type SetupCaller, type SetupHttpOut } from "@/lib/setupAssist/setupAssistHttp";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const noStore = { "Cache-Control": "private, no-store" };
const send = (o: SetupHttpOut) => NextResponse.json(o.body, { status: o.status, headers: noStore });

async function caller(request: NextRequest, route: string): Promise<SetupCaller | null> {
  const p = await resolveRequestDesktopSession(request, { requiredScope: "release_gate:read", route, allowApiKey: false });
  if (!p) return null;
  return { organizationId: p.organizationId, userId: p.userId, surface: "desktop" };
}

export async function GET(request: NextRequest): Promise<NextResponse> {
  const c = await caller(request, "GET /api/desktop/setup-assist");
  if (!c) return send({ status: 401, body: { ok: false, error: "desktop_session_required" } });
  return send(await readSetupAssist(c, request.nextUrl.searchParams.get("task")));
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  const c = await caller(request, "POST /api/desktop/setup-assist");
  if (!c) return send({ status: 401, body: { ok: false, error: "desktop_session_required" } });
  const body = await request.json().catch(() => null);
  return send(await writeSetupAssist(c, body && typeof body === "object" && !Array.isArray(body) ? body : null));
}
