import { NextResponse, type NextRequest } from "next/server";
import { currentContext } from "@/lib/auth/currentContext";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { isSameOriginRequest } from "@/lib/auth/requestOrigin";
import { record as recordAudit } from "@/lib/audit/secureAudit";
import { id as idFactory, newCorrelationId } from "@/lib/domain/ids";
import { prisma } from "@/lib/db";
import { readTwoStepPreview } from "@/lib/iam/twoStepCoverageFacts";
import { DEFAULT_SESSION_HOURS, IDLE_POLICY_MINUTES, isIdlePolicyMinutes, isSessionPolicyHours } from "@/lib/auth/sessionPolicy";

export const dynamic = "force-dynamic";
const noStore = { "Cache-Control": "private, no-store" };

/**
 * GET/PUT the workspace's session limits. Members read; owners change them.
 * maxSessionHours: sign in again this long after signing in (null = default).
 * idleMinutes: sign in again after this long with no activity in the browser (null = none).
 * PUT changes only the fields it sends. Turning requireMfa on is refused with 409 would_stop_password_sign_ins
 * when someone signed in with only a password in the last 30 days, or that can't be read, unless confirm is true.
 */
export async function GET(): Promise<NextResponse> {
  const c = await currentContext();
  if (!c.isAuthenticated || !c.organizationId || !c.roles.length) return NextResponse.json({ ok: false, error: "workspace_membership_required" }, { status: 403, headers: noStore });
  const row = await prisma.workspaceSessionPolicy.findUnique({ where: { organizationId: String(c.organizationId) }, select: { maxSessionHours: true, idleMinutes: true, requireMfa: true } }).catch(() => undefined);
  if (row === undefined) return NextResponse.json({ ok: false, error: "session_policy_unavailable" }, { status: 503, headers: noStore });
  return NextResponse.json({ ok: true, data: { maxSessionHours: row?.maxSessionHours ?? null, idleMinutes: row?.idleMinutes ?? null, requireMfa: row?.requireMfa ?? false, idleOptions: IDLE_POLICY_MINUTES, defaultHours: DEFAULT_SESSION_HOURS, canEdit: c.roles.includes("owner") } }, { headers: noStore });
}

export async function PUT(request: NextRequest): Promise<NextResponse> {
  if (!isSameOriginRequest(request)) return NextResponse.json({ ok: false, error: "cross_origin_refused" }, { status: 403, headers: noStore });
  const c = await currentContext();
  if (!c.isAuthenticated || !c.organizationId || !c.userId) return NextResponse.json({ ok: false, error: "workspace_membership_required" }, { status: 403, headers: noStore });
  if (!c.roles.includes("owner")) return NextResponse.json({ ok: false, error: "workspace_owner_required" }, { status: 403, headers: noStore });
  const body = await request.json().catch(() => null) as { maxSessionHours?: unknown; idleMinutes?: unknown; requireMfa?: unknown; confirm?: unknown } | null;
  if (!body || typeof body !== "object" || (!("maxSessionHours" in body) && !("idleMinutes" in body) && !("requireMfa" in body))) return NextResponse.json({ ok: false, error: "invalid_payload" }, { status: 400, headers: noStore });
  if ("maxSessionHours" in body && !(body.maxSessionHours === null || isSessionPolicyHours(body.maxSessionHours))) return NextResponse.json({ ok: false, error: "invalid_payload" }, { status: 400, headers: noStore });
  if ("idleMinutes" in body && !(body.idleMinutes === null || isIdlePolicyMinutes(body.idleMinutes))) return NextResponse.json({ ok: false, error: "invalid_payload" }, { status: 400, headers: noStore });
  if ("requireMfa" in body && typeof body.requireMfa !== "boolean") return NextResponse.json({ ok: false, error: "invalid_payload" }, { status: 400, headers: noStore });
  // Don't let an owner lock themselves out: they turn on two-step sign-in for themselves first.
  if (body.requireMfa === true) {
    const session = await getServerSession(authOptions).catch(() => null);
    if ((session as { passwordOnly?: boolean } | null)?.passwordOnly === true) return NextResponse.json({ ok: false, error: "owner_mfa_required_first", detail: "Turn on two-step sign-in for your own account and sign in again with it, then require it for the workspace." }, { status: 409, headers: noStore });
  }
  const organizationId = String(c.organizationId);
  let next: { maxSessionHours: number | null; idleMinutes: number | null; requireMfa: boolean };
  let before: { maxSessionHours: number | null; idleMinutes: number | null; requireMfa: boolean };
  try {
    const current = await prisma.workspaceSessionPolicy.findUnique({ where: { organizationId }, select: { maxSessionHours: true, idleMinutes: true, requireMfa: true } });
    before = { maxSessionHours: current?.maxSessionHours ?? null, idleMinutes: current?.idleMinutes ?? null, requireMfa: current?.requireMfa ?? false };
    next = {
      maxSessionHours: "maxSessionHours" in body ? (body.maxSessionHours as number | null) : before.maxSessionHours,
      idleMinutes: "idleMinutes" in body ? (body.idleMinutes as number | null) : before.idleMinutes,
      requireMfa: "requireMfa" in body ? (body.requireMfa as boolean) : before.requireMfa,
    };
    // Requiring two-step sign-in ends every password-only session at once, so say who that stops first.
    if (next.requireMfa && !before.requireMfa && body.confirm !== true) {
      const stopped = await readTwoStepPreview(organizationId, new Date());
      if (stopped === null || stopped.length > 0) {
        return NextResponse.json({
          ok: false, error: "would_stop_password_sign_ins", people: stopped,
          message: stopped === null
            ? "V19 couldn't read who signs in with only a password, so it can't say who this would stop. Confirm to require two-step sign-in anyway."
            : `${stopped.length === 1 ? "1 person" : `${stopped.length} people`} signed in with only a password in the last 30 days and would be asked to sign in again with two-step: ${stopped.map((p) => p.email).join(", ")}. Confirm to require it anyway.`,
        }, { status: 409, headers: noStore });
      }
    }
    if (next.maxSessionHours === null && next.idleMinutes === null && !next.requireMfa) await prisma.workspaceSessionPolicy.deleteMany({ where: { organizationId } });
    else await prisma.workspaceSessionPolicy.upsert({ where: { organizationId }, create: { organizationId, ...next, updatedBy: String(c.userId) }, update: { ...next, updatedBy: String(c.userId) } });
  } catch {
    return NextResponse.json({ ok: false, error: "session_policy_unavailable" }, { status: 503, headers: noStore });
  }
  await recordAudit({
    organizationId: idFactory.organization(organizationId), actorUserId: idFactory.user(String(c.userId)), actorKind: "user",
    action: "governance.update", outcome: "success", entityRef: "session_policy", correlationId: newCorrelationId(), source: "live",
    detail: { kind: "session_policy", before, after: next, ...(body.confirm === true && next.requireMfa && !before.requireMfa ? { confirmed: true } : {}) },
  }).catch(() => undefined);
  return NextResponse.json({ ok: true, data: next }, { headers: noStore });
}
