/**
 * /api/control/audit-streams: the cockpit's SIEM audit streams (Audit & security page).
 *
 * GET     list streams with their health and the destination kinds V19 offers (owners and admins).
 * PUT     create or update a stream by name (same body as PUT /api/v1/audit/streams).
 * POST    ?action=test&name=…: send one labelled test event now.
 * DELETE  ?name=…: remove a stream.
 *
 * Same service as the public API and the desktop app; every change and test is in the audit log.
 * Streams send the audit trail outside V19, so only current workspace owners and admins can see or change them.
 */
import { NextResponse, type NextRequest } from "next/server";
import { currentContext } from "@/lib/auth/currentContext";
import { isSameOriginRequest } from "@/lib/auth/requestOrigin";
import { AUDIT_STREAM_KIND_INFO, DATADOG_SITES } from "@/lib/audit/auditStream";
import { issuerUrl } from "@/lib/credentials/deployToken";
import { listAuditStreams, removeAuditStream, testAuditStream, upsertAuditStream, type AdminResult, type StreamWriter } from "@/lib/audit/auditStreamAdmin";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const noStore = { "Cache-Control": "private, no-store" };
const fail = (error: string, status: number) => NextResponse.json({ ok: false, error }, { status, headers: noStore });
const reply = (r: AdminResult) => NextResponse.json(r.body, { status: r.status, headers: noStore });

async function admin(): Promise<StreamWriter | null> {
  const c = await currentContext();
  if (!c.isAuthenticated || !c.organizationId || !c.userId) return null;
  if (!c.roles.includes("owner") && !c.roles.includes("admin")) return null;
  return { organizationId: String(c.organizationId), userId: String(c.userId), via: { surface: "cockpit" } };
}

export async function GET(): Promise<NextResponse> {
  const w = await admin();
  if (!w) return fail("workspace_admin_required", 403);
  const listed = await listAuditStreams(w.organizationId);
  if (listed.status !== 200) return reply(listed);
  return NextResponse.json({ ...listed.body, kinds: AUDIT_STREAM_KIND_INFO, datadogSites: DATADOG_SITES, issuer: issuerUrl() }, { headers: noStore });
}

export async function PUT(request: NextRequest): Promise<NextResponse> {
  if (!isSameOriginRequest(request)) return fail("cross_origin_refused", 403);
  const w = await admin();
  if (!w) return fail("workspace_admin_required", 403);
  let body: unknown;
  try { const text = await request.text(); if (text.length > 8 * 1024) return fail("payload_too_large", 413); body = JSON.parse(text); } catch { return fail("invalid_json", 400); }
  return reply(await upsertAuditStream(w, body));
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  if (!isSameOriginRequest(request)) return fail("cross_origin_refused", 403);
  const w = await admin();
  if (!w) return fail("workspace_admin_required", 403);
  if (request.nextUrl.searchParams.get("action") !== "test") return fail("unknown_action", 400);
  return reply(await testAuditStream(w, request.nextUrl.searchParams.get("name")));
}

export async function DELETE(request: NextRequest): Promise<NextResponse> {
  if (!isSameOriginRequest(request)) return fail("cross_origin_refused", 403);
  const w = await admin();
  if (!w) return fail("workspace_admin_required", 403);
  return reply(await removeAuditStream(w, request.nextUrl.searchParams.get("name")));
}
