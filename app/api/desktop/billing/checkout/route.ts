/**
 * POST /api/desktop/billing/checkout
 *
 * Starts a one-time AI credit Checkout from the desktop app (Settings → Usage & billing). Only a paired
 * desktop session of a current workspace owner or admin may call it; the role is re-read on every
 * request. The same shared core as the cockpit runs (lib/billing/creditCheckoutStart.ts), so prices,
 * idempotency and the "nothing is added until Stripe confirms" rule are identical. The app opens the
 * returned Stripe page in the browser; card details never enter the app.
 */
import { NextResponse, type NextRequest } from "next/server";
import { prisma } from "@/lib/db";
import { resolveCorrelationId } from "@/lib/api";
import { apiSuccess } from "@/lib/api/dtoMappers";
import { startCreditCheckout } from "@/lib/billing/creditCheckoutStart";
import { resolveRequestDesktopSession } from "@/lib/desktop/resolveRequestDesktopSession";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const RETURN = "https://visionxixlabs.com/desktop/billing/return";

export async function POST(request: NextRequest): Promise<NextResponse> {
  const principal = await resolveRequestDesktopSession(request, {
    requiredScope: "release_gate:read",
    route: "/api/desktop/billing/checkout",
    requireActiveAccess: false,
    allowApiKey: false,
    requireWorkspaceAdmin: true,
  });
  if (!principal || principal.credentialKind !== "desktop_session") {
    return NextResponse.json({ ok: false, error: "desktop_session_required", message: "Sign in to V19 again as a workspace owner or admin to add credit." }, { status: 401 });
  }
  let email: string | null = null;
  try {
    email = (await prisma.user.findUnique({ where: { id: principal.userId }, select: { email: true } }))?.email ?? null;
  } catch {
    return NextResponse.json({ ok: false, error: "billing_storage_unavailable" }, { status: 503 });
  }
  const body = await request.json().catch(() => null) as { sku?: unknown; acceptedTermsVersion?: unknown } | null;
  const started = await startCreditCheckout({
    context: { organizationId: String(principal.organizationId), userId: principal.userId, email },
    correlationId: resolveCorrelationId(request.headers),
    idempotencyKey: request.headers.get("idempotency-key"),
    // The workspace always comes from the paired session, never from the request body.
    body: body ? { sku: body.sku, acceptedTermsVersion: body.acceptedTermsVersion } : null,
    successUrl: `${RETURN}?credit=success`,
    cancelUrl: `${RETURN}?credit=cancelled`,
  });
  if (!started.ok) return started;
  // Desktop responses carry their payload under `data`.
  const { url } = await started.json() as { url: string };
  return NextResponse.json(apiSuccess({ url }));
}
