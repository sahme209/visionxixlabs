import { NextResponse, type NextRequest } from "next/server";
import { currentContext } from "@/lib/auth/currentContext";
import { isAdminOrOwner } from "@/lib/auth/platformAdmin";
import { isSameOriginRequest } from "@/lib/auth/requestOrigin";
import { EVALUATION_REFUSAL } from "@/lib/billing/evaluationCredit";
import { readEvaluationState, startEvaluation } from "@/lib/billing/evaluationCreditGrant";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Self-serve company evaluation: an owner or admin starts it with one click. */
export async function POST(request: NextRequest) {
  if (!isSameOriginRequest(request)) return NextResponse.json({ ok: false, error: "invalid_request_origin" }, { status: 403 });
  const ctx = await currentContext();
  if (!ctx.isAuthenticated || !ctx.organizationId || !ctx.userId) return NextResponse.json({ ok: false, error: "auth_required" }, { status: 401 });
  if (!isAdminOrOwner({ email: ctx.email, roles: ctx.roles })) return NextResponse.json({ ok: false, error: "workspace_owner_required", message: "Only a workspace owner or admin can start the evaluation." }, { status: 403 });
  try {
    const decision = await startEvaluation({ organizationId: String(ctx.organizationId), userId: String(ctx.userId) });
    if (!decision.start) {
      const state = await readEvaluationState(String(ctx.organizationId)).catch(() => null);
      return NextResponse.json({ ok: false, error: decision.reason, message: EVALUATION_REFUSAL[decision.reason], expiresAt: state?.expiresAt ?? null }, { status: 409 });
    }
    return NextResponse.json({ ok: true, data: { cents: decision.cents, expiresAt: decision.expiresAt.toISOString() } });
  } catch {
    return NextResponse.json({ ok: false, error: "evaluation_unavailable", message: "The evaluation couldn't be started. Refresh and try again." }, { status: 503 });
  }
}
