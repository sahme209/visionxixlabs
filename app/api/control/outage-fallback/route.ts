/**
 * /api/control/outage-fallback — what protected releases do when V19 can't be reached (cockpit, Agent gateway page).
 *
 * GET  ?organizationId=  the workspace's fallback rules, the key the gate must trust, and how many emergency
 *      changes await review (any workspace member).
 * POST { organizationId, action: "issue", repositories, environments, waitMinutes, validDays }  owners only;
 *      returns the signed rule to store as the V19_OUTAGE_FALLBACK secret, shown once.
 * POST { organizationId, action: "revoke", ruleId }  owners only.
 * POST { organizationId, action: "review", id, note }  owners and admins review an emergency change afterwards.
 *
 * The fallback is off until an owner issues a rule. Every change is in the audit log.
 */
import { NextResponse, type NextRequest } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { isSameOriginRequest } from "@/lib/auth/requestOrigin";
import { authorizedForOrganization } from "@/lib/axiom/workspaceAuthority";
import { issueFallbackRule, listFallbackRules, reviewEmergencyChange, revokeFallbackRule } from "@/lib/governance/outageFallbackService";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const noStore = { "Cache-Control": "private, no-store" };
const json = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: noStore });

async function sessionUser() {
  const session = await getServerSession(authOptions);
  const user = session?.user as { id?: string; email?: string | null } | undefined;
  return user?.id ? { id: user.id, email: user.email ?? null } : null;
}

export async function GET(req: NextRequest): Promise<NextResponse> {
  const user = await sessionUser();
  if (!user) return json({ ok: false, error: "sign_in_required" }, 401);
  const organizationId = req.nextUrl.searchParams.get("organizationId");
  if (!(await authorizedForOrganization(user.id, organizationId))) return json({ ok: false, error: "forbidden" }, 403);
  const result = await listFallbackRules(organizationId!);
  return result.ok ? json(result) : json(result, 503);
}

export async function POST(req: NextRequest): Promise<NextResponse> {
  if (!isSameOriginRequest(req)) return json({ ok: false, error: "cross_origin_refused" }, 403);
  const user = await sessionUser();
  if (!user) return json({ ok: false, error: "sign_in_required" }, 401);
  const text = await req.text().catch(() => "");
  if (text.length > 16 * 1024) return json({ ok: false, error: "payload_too_large" }, 413);
  let body: Record<string, unknown> = {};
  try { const v = JSON.parse(text); if (v && typeof v === "object" && !Array.isArray(v)) body = v; } catch { /* invalid */ }
  const organizationId = body.organizationId;
  // Owner-only actions check the owner role again inside the service.
  if (!(await authorizedForOrganization(user.id, organizationId, true))) return json({ ok: false, error: "forbidden" }, 403);
  const org = organizationId as string;
  if (body.action === "issue") {
    const r = await issueFallbackRule({ organizationId: org, userId: user.id, userEmail: user.email, body });
    return r.ok ? json(r) : json(r, r.status);
  }
  if (body.action === "revoke") {
    const r = await revokeFallbackRule({ organizationId: org, userId: user.id, ruleId: body.ruleId });
    return r.ok ? json(r) : json(r, r.status);
  }
  if (body.action === "review") {
    if (typeof body.id !== "string" || body.id.length === 0 || body.id.length > 64) return json({ ok: false, error: "invalid_id" }, 400);
    const r = await reviewEmergencyChange({ organizationId: org, userId: user.id, userEmail: user.email, id: body.id, note: body.note });
    return r.ok ? json(r) : json(r, r.status);
  }
  return json({ ok: false, error: "invalid_action" }, 400);
}
