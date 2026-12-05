/**
 * /api/control/evidence-schedules — scheduled evidence delivery in the cockpit (Insights).
 *
 * GET   schedules, recent deliveries and the bucket streams packs can go to (anyone who can read audit
 *       evidence); `?deliveryId=` downloads one delivered pack with its signature.
 * POST  { action: "create" | "pause" | "resume" | "remove" | "run", ... } (owners and admins).
 *
 * Same rules as the desktop app and the public API (lib/compliance/evidenceScheduleServer.ts).
 */
import { NextResponse, type NextRequest } from "next/server";
import { currentContext } from "@/lib/auth/currentContext";
import { canReadAuditEvidence } from "@/lib/auth/platformAdmin";
import { isSameOriginRequest } from "@/lib/auth/requestOrigin";
import { readEvidenceSchedules, writeEvidenceSchedules, type EvidenceHttpOut } from "@/lib/compliance/evidenceScheduleServer";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 60;
const noStore = { "Cache-Control": "private, no-store" };
const send = (o: EvidenceHttpOut) => o.download
  ? new NextResponse(o.download.text, { status: 200, headers: { ...noStore, "Content-Type": "application/json", "Content-Disposition": `attachment; filename="${o.download.filename}"` } })
  : NextResponse.json(o.body, { status: o.status, headers: noStore });

export async function GET(request: NextRequest): Promise<NextResponse> {
  const c = await currentContext();
  if (!c.isAuthenticated || !c.organizationId || !c.userId) return send({ status: 401, body: { ok: false, error: "sign_in_required" } });
  if (!canReadAuditEvidence({ email: c.email, roles: c.roles })) return send({ status: 403, body: { ok: false, error: "audit_access_required" } });
  return send(await readEvidenceSchedules(String(c.organizationId), request.nextUrl.searchParams));
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  if (!isSameOriginRequest(request)) return send({ status: 403, body: { ok: false, error: "cross_origin_refused" } });
  const c = await currentContext();
  if (!c.isAuthenticated || !c.organizationId || !c.userId) return send({ status: 401, body: { ok: false, error: "sign_in_required" } });
  const text = await request.text().catch(() => "");
  if (text.length > 4 * 1024) return send({ status: 413, body: { ok: false, error: "payload_too_large" } });
  let body: unknown = null;
  try { body = JSON.parse(text); } catch { /* invalid */ }
  return send(await writeEvidenceSchedules({ organizationId: String(c.organizationId), userId: String(c.userId) }, body && typeof body === "object" ? body as Record<string, unknown> : null));
}
