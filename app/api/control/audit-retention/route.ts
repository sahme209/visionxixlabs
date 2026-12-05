/**
 * /api/control/audit-retention — the cockpit's audit retention and legal holds (Audit & security page).
 *
 * GET   the policy, legal holds and what the next retention run would remove (anyone who can read audit evidence).
 * POST  { action: "policy" | "hold" | "release", ... } (owners set retention and release holds; owners and admins place holds).
 *
 * Same rules as the desktop app and the public API (lib/audit/retentionServer.ts); every change is in the audit log.
 */
import { NextResponse, type NextRequest } from "next/server";
import { currentContext } from "@/lib/auth/currentContext";
import { canReadAuditEvidence } from "@/lib/auth/platformAdmin";
import { isSameOriginRequest } from "@/lib/auth/requestOrigin";
import { readRetention, writeRetention, type RetentionHttpOut } from "@/lib/audit/retentionServer";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const noStore = { "Cache-Control": "private, no-store" };
const send = (o: RetentionHttpOut) => NextResponse.json(o.body, { status: o.status, headers: noStore });

export async function GET(): Promise<NextResponse> {
  const c = await currentContext();
  if (!c.isAuthenticated || !c.organizationId || !c.userId) return send({ status: 401, body: { ok: false, error: "sign_in_required" } });
  if (!canReadAuditEvidence({ email: c.email, roles: c.roles })) return send({ status: 403, body: { ok: false, error: "audit_access_required" } });
  return send(await readRetention(String(c.organizationId)));
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  if (!isSameOriginRequest(request)) return send({ status: 403, body: { ok: false, error: "cross_origin_refused" } });
  const c = await currentContext();
  if (!c.isAuthenticated || !c.organizationId || !c.userId) return send({ status: 401, body: { ok: false, error: "sign_in_required" } });
  const text = await request.text().catch(() => "");
  if (text.length > 8 * 1024) return send({ status: 413, body: { ok: false, error: "payload_too_large" } });
  let body: unknown = null;
  try { body = JSON.parse(text); } catch { /* invalid */ }
  return send(await writeRetention({ organizationId: String(c.organizationId), userId: String(c.userId) }, body && typeof body === "object" ? body as Record<string, unknown> : null));
}
