/**
 * /api/desktop/audit/streams: SIEM audit streams from the desktop app (Settings → Audit).
 *
 * GET     list streams, their health and the destination kinds (owners and admins).
 * PUT     create or update a stream by name (same body as PUT /api/v1/audit/streams).
 * POST    { action: "test", name }: send one labelled test event now.
 * DELETE  ?name=…: remove a stream.
 *
 * Same service as the cockpit and the public API; the workspace always comes from the desktop session.
 */
import { NextResponse, type NextRequest } from "next/server";
import { resolveRequestDesktopSession } from "@/lib/desktop/resolveRequestDesktopSession";
import { AUDIT_STREAM_KIND_INFO, DATADOG_SITES } from "@/lib/audit/auditStream";
import { streamErrorText } from "@/lib/audit/auditStreamForm";
import { issuerUrl } from "@/lib/credentials/deployToken";
import { listAuditStreams, removeAuditStream, testAuditStream, upsertAuditStream, type AdminResult, type StreamWriter } from "@/lib/audit/auditStreamAdmin";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const noStore = { "Cache-Control": "private, no-store" };
// Failures carry a plain-language `message` too: the desktop client shows it as the error.
const reply = (r: AdminResult) => NextResponse.json(r.body.ok ? r.body : { ...r.body, message: streamErrorText(r.body.error as string | undefined, r.body.detail as string | undefined) }, { status: r.status, headers: noStore });
const denied = () => NextResponse.json({ ok: false, error: "workspace_admin_required" }, { status: 403, headers: noStore });

async function admin(request: NextRequest, route: string): Promise<StreamWriter | null> {
  const session = await resolveRequestDesktopSession(request, { requiredScope: "pipeline:read", route, allowApiKey: false, requireWorkspaceAdmin: true });
  if (!session) return null;
  return { organizationId: String(session.organizationId), userId: String(session.userId), via: { surface: "desktop" } };
}

async function readBody(request: NextRequest): Promise<unknown> {
  const text = await request.text();
  if (text.length > 8 * 1024) throw new Error("too_large");
  return JSON.parse(text);
}

export async function GET(request: NextRequest): Promise<Response> {
  const w = await admin(request, "GET /api/desktop/audit/streams");
  if (!w) return denied();
  const listed = await listAuditStreams(w.organizationId);
  if (listed.status !== 200) return reply(listed);
  return NextResponse.json({ ok: true, data: { streams: listed.body.data, kinds: AUDIT_STREAM_KIND_INFO, datadogSites: DATADOG_SITES, issuer: issuerUrl() } }, { headers: noStore });
}

export async function PUT(request: NextRequest): Promise<Response> {
  const w = await admin(request, "PUT /api/desktop/audit/streams");
  if (!w) return denied();
  let body: unknown;
  try { body = await readBody(request); } catch { return NextResponse.json({ ok: false, error: "invalid_json" }, { status: 400, headers: noStore }); }
  return reply(await upsertAuditStream(w, body));
}

export async function POST(request: NextRequest): Promise<Response> {
  const w = await admin(request, "POST /api/desktop/audit/streams");
  if (!w) return denied();
  let body: { action?: unknown; name?: unknown };
  try { body = (await readBody(request)) as typeof body; } catch { return NextResponse.json({ ok: false, error: "invalid_json" }, { status: 400, headers: noStore }); }
  if (body?.action !== "test") return NextResponse.json({ ok: false, error: "unknown_action" }, { status: 400, headers: noStore });
  return reply(await testAuditStream(w, body.name));
}

export async function DELETE(request: NextRequest): Promise<Response> {
  const w = await admin(request, "DELETE /api/desktop/audit/streams");
  if (!w) return denied();
  return reply(await removeAuditStream(w, request.nextUrl.searchParams.get("name")));
}
