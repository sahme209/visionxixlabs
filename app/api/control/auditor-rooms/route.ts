import { randomUUID } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { currentContext } from "@/lib/auth/currentContext";
import { isAdminOrOwner } from "@/lib/auth/platformAdmin";
import { isSameOriginRequest } from "@/lib/auth/requestOrigin";
import { record as auditRecord } from "@/lib/audit/secureAudit";
import type { CorrelationId, OrganizationId, UserId } from "@/lib/domain/ids";
import { AUDITOR_ROOM, paidAddOnsLive } from "@/lib/billing/paidAddOns";
import { isSelfServiceBillingEnabled } from "@/lib/billing/publicPlanCatalog";
import { createAddOnCheckoutSession, creditCheckoutMode } from "@/lib/billing/stripeHelper";
import { isRegulatorFramework } from "@/lib/compliance/regulatorPack";
import { validateAuditorRoomInput } from "@/lib/compliance/auditorRoom";
import { bindAuditorRoomCheckout, createAuditorRoomIntent, listAuditorRooms, markAuditorRoomCheckoutNotStarted } from "@/lib/compliance/auditorRoomStore";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const noStore = { "Cache-Control": "private, no-store" };
const origin = (req: NextRequest) => process.env.NEXT_PUBLIC_APP_URL?.trim() || req.nextUrl.origin;

/** GET: the workspace's auditor rooms. Links are shown to owners and admins only. */
export async function GET(req: NextRequest) {
  const c = await currentContext();
  if (!c.isAuthenticated || !c.organizationId || !c.userId || !c.roles.length) return NextResponse.json({ ok: false, error: "workspace_membership_required" }, { status: 403, headers: noStore });
  const admin = isAdminOrOwner({ email: c.email, roles: c.roles });
  try {
    const rooms = await listAuditorRooms(String(c.organizationId), admin ? origin(req) : null);
    return NextResponse.json({ ok: true, live: paidAddOnsLive(), priceCents: AUDITOR_ROOM.priceCents, openDays: AUDITOR_ROOM.openDays, rooms }, { headers: noStore });
  } catch {
    return NextResponse.json({ ok: false, error: "rooms_unavailable" }, { status: 503, headers: noStore });
  }
}

/**
 * POST { framework, from, to, auditorLabel } with an Idempotency-Key header: records the room and
 * starts a one-time card checkout for the room's price. The room opens when the payment arrives.
 */
export async function POST(req: NextRequest) {
  if (!isSameOriginRequest(req)) return NextResponse.json({ ok: false, error: "invalid_request_origin" }, { status: 403, headers: noStore });
  const c = await currentContext();
  if (!c.isAuthenticated || !c.organizationId || !c.userId) return NextResponse.json({ ok: false, error: "auth_required" }, { status: 401, headers: noStore });
  if (!isAdminOrOwner({ email: c.email, roles: c.roles })) return NextResponse.json({ ok: false, error: "workspace_owner_required" }, { status: 403, headers: noStore });
  // Off until the owner approves the price: nothing is offered and nothing can be bought.
  if (!paidAddOnsLive() || !isSelfServiceBillingEnabled() || !creditCheckoutMode()) return NextResponse.json({ ok: false, error: "auditor_room_not_available", message: "Auditor rooms are not available yet." }, { status: 503, headers: noStore });
  if (!c.email) return NextResponse.json({ ok: false, error: "billing_email_required" }, { status: 400, headers: noStore });
  const idempotencyKey = req.headers.get("idempotency-key")?.trim() ?? "";
  if (!/^[A-Za-z0-9_-]{16,100}$/.test(idempotencyKey)) return NextResponse.json({ ok: false, error: "idempotency_key_required" }, { status: 400, headers: noStore });
  const body = await req.json().catch(() => null) as Record<string, unknown> | null;
  const input = validateAuditorRoomInput({ framework: body?.framework, from: body?.from, to: body?.to, auditorLabel: body?.auditorLabel }, isRegulatorFramework, new Date());
  if (!input.ok) return NextResponse.json({ ok: false, error: input.error }, { status: 400, headers: noStore });
  const organizationId = String(c.organizationId), userId = String(c.userId), correlationId = randomUUID();

  let intent;
  try {
    intent = await createAuditorRoomIntent({ organizationId, userId, correlationId, idempotencyKey: `auditor_room_${idempotencyKey}`, ...input.value });
  } catch (e) {
    if (e instanceof Error && e.message === "idempotency_key_conflict") return NextResponse.json({ ok: false, error: "idempotency_key_conflict" }, { status: 409, headers: noStore });
    return NextResponse.json({ ok: false, error: "billing_storage_unavailable" }, { status: 503, headers: noStore });
  }
  const { purchase, room } = intent;
  if (purchase.status !== "pending" || purchase.stripeCheckoutSessionId) {
    // A retry after checkout started: the room list shows its state; never start a second payment.
    return NextResponse.json({ ok: false, error: "purchase_already_started", roomId: room.id, purchaseStatus: purchase.status }, { status: 409, headers: noStore });
  }
  if (intent.created) {
    try {
      await auditRecord({ organizationId: organizationId as OrganizationId, actorUserId: userId as UserId, action: "auditor_room.requested", outcome: "success", entityRef: `auditor_room:${room.id}`, correlationId: correlationId as CorrelationId, detail: { framework: room.framework, from: input.value.periodFrom.toISOString().slice(0, 10), to: input.value.periodTo.toISOString().slice(0, 10), auditorLabel: room.auditorLabel, priceCents: purchase.pricePaidCents, purchaseId: purchase.id } });
    } catch { /* best-effort */ }
  }
  const base = origin(req);
  const checkout = await createAddOnCheckoutSession({
    purchaseId: purchase.id, organizationId, email: c.email, sku: purchase.sku, displayName: `Auditor Room · ${room.auditorLabel}`,
    priceCents: purchase.pricePaidCents, idempotencyKey: `auditor-room:${organizationId}:${idempotencyKey}`,
    successUrl: `${base}/control/audit-security?auditor_room=paid#auditor-room`, cancelUrl: `${base}/control/audit-security?auditor_room=cancelled#auditor-room`,
  });
  if (!checkout.ok || !checkout.url || !checkout.sessionId) {
    if (!checkout.ok && checkout.outcome === "not_dispatched") await markAuditorRoomCheckoutNotStarted(purchase.id);
    return NextResponse.json({ ok: false, error: "stripe_checkout_unavailable", roomId: room.id }, { status: 503, headers: noStore });
  }
  try {
    if (!(await bindAuditorRoomCheckout(purchase.id, organizationId, checkout.sessionId))) return NextResponse.json({ ok: false, error: "checkout_reconciliation_required", roomId: room.id }, { status: 409, headers: noStore });
  } catch {
    return NextResponse.json({ ok: false, error: "billing_storage_unavailable", roomId: room.id }, { status: 503, headers: noStore });
  }
  return NextResponse.json({ ok: true, url: checkout.url, roomId: room.id }, { headers: noStore });
}
