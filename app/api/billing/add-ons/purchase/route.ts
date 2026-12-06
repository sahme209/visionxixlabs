import { NextResponse, type NextRequest } from "next/server";

import { currentContext } from "@/lib/auth/currentContext";
import { isAdminOrOwner } from "@/lib/auth/platformAdmin";
import { isSameOriginRequest } from "@/lib/auth/requestOrigin";
import { resolveCorrelationId } from "@/lib/api";
import { startCreditCheckout } from "@/lib/billing/creditCheckoutStart";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(request: NextRequest) {
  const correlationId = resolveCorrelationId(request.headers);
  if (!isSameOriginRequest(request)) {
    return NextResponse.json({ ok: false, error: "invalid_request_origin" }, { status: 403 });
  }
  const context = await currentContext();
  if (!context.isAuthenticated || !context.organizationId || !context.userId) {
    return NextResponse.json({ ok: false, error: "auth_required" }, { status: 401 });
  }
  if (!isAdminOrOwner({ email: context.email, roles: context.roles })) {
    return NextResponse.json({ ok: false, error: "workspace_owner_required" }, { status: 403 });
  }
  const origin = process.env.NEXT_PUBLIC_APP_URL?.trim() || request.nextUrl.origin;
  return startCreditCheckout({
    context: { organizationId: String(context.organizationId), userId: String(context.userId), email: context.email },
    correlationId,
    idempotencyKey: request.headers.get("idempotency-key"),
    body: await request.json().catch(() => null) as { sku?: unknown; organizationId?: unknown; acceptedTermsVersion?: unknown } | null,
    successUrl: `${origin}/control/usage-billing?credit_checkout=success`,
    cancelUrl: `${origin}/control/usage-billing?credit_checkout=cancelled`,
  });
}
