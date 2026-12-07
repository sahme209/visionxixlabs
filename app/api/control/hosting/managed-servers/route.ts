/**
 * GET  /api/control/hosting/managed-servers   The workspace's V19-run servers, with sizes and prices.
 * POST /api/control/hosting/managed-servers   (owners and admins, Idempotency-Key header)
 *   { action: "create", name, size }   records the server and starts a one-time card checkout for 30 days
 *   { action: "renew", serverId }      starts a one-time card checkout for 30 more days
 *   { action: "cancel", serverId }     nothing more is charged; it runs to the end of the paid time, then stops
 * The machine itself is started and stopped by /api/cron/managed-servers after payment.
 */
import { randomUUID } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { currentContext } from "@/lib/auth/currentContext";
import { isAdminOrOwner } from "@/lib/auth/platformAdmin";
import { isSameOriginRequest } from "@/lib/auth/requestOrigin";
import { record as auditRecord } from "@/lib/audit/secureAudit";
import type { CorrelationId, OrganizationId, UserId } from "@/lib/domain/ids";
import { isSelfServiceBillingEnabled } from "@/lib/billing/publicPlanCatalog";
import { createAddOnCheckoutSession, creditCheckoutMode } from "@/lib/billing/stripeHelper";
import { managedAwsConfig } from "@/lib/hosting/managedServerAws";
import { isManagedServerSize, MANAGED_SERVER, MANAGED_SERVER_SIZES, managedServerSize, managedServersLive, managedServersRenewable, managedServersWaitReason, serverGap, validManagedServerName } from "@/lib/hosting/managedServers";
import {
  bindManagedServerCheckout, cancelManagedServer, appsWithoutServer, countOwnHostingServers, createManagedServerIntent, createManagedServerRenewal, listManagedServers,
  ManagedServerIntentError, markManagedServerCheckoutNotStarted,
} from "@/lib/hosting/managedServerStore";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const noStore = { "Cache-Control": "private, no-store" };
const fail = (error: string, status: number, extra: Record<string, unknown> = {}) => NextResponse.json({ ok: false, error, ...extra }, { status, headers: noStore });
const origin = (req: NextRequest) => process.env.NEXT_PUBLIC_APP_URL?.trim() || req.nextUrl.origin;

/** Sold only when the add-on is approved, card checkout works and V19's AWS account is set up. */
const billingReady = () => isSelfServiceBillingEnabled() && Boolean(creditCheckoutMode()) && managedAwsConfig() !== null;
const available = () => managedServersLive() && billingReady();
/** Renewing an existing server is not held by AWS's subprocessor notice period for new customers. */
const renewable = () => managedServersRenewable() && billingReady();

export async function GET() {
  const c = await currentContext();
  if (!c.isAuthenticated || !c.organizationId || !c.userId || !c.roles.length) return fail("workspace_membership_required", 403);
  try {
    const [servers, ownServers, waitingApps] = await Promise.all([listManagedServers(String(c.organizationId)), countOwnHostingServers(String(c.organizationId)), appsWithoutServer(String(c.organizationId)).catch(() => [] as string[])]);
    return NextResponse.json({ ok: true, live: available(), renewable: renewable(), waitReason: billingReady() ? managedServersWaitReason() : null, canEdit: isAdminOrOwner({ email: c.email, roles: c.roles }), periodDays: MANAGED_SERVER.periodDays, graceDays: MANAGED_SERVER.graceDays, holdDays: MANAGED_SERVER.holdDays,
      sizes: MANAGED_SERVER_SIZES.map(({ size, label, priceCents, vcpus, memoryGb, diskGb }) => ({ size, label, priceCents, vcpus, memoryGb, diskGb })), servers, ownServers, gap: serverGap(waitingApps, ownServers) }, { headers: noStore });
  } catch {
    return fail("managed_servers_unavailable", 503);
  }
}

export async function POST(req: NextRequest) {
  if (!isSameOriginRequest(req)) return fail("invalid_request_origin", 403);
  const c = await currentContext();
  if (!c.isAuthenticated || !c.organizationId || !c.userId) return fail("auth_required", 401);
  if (!isAdminOrOwner({ email: c.email, roles: c.roles })) return fail("workspace_owner_required", 403);
  const body = await req.json().catch(() => null) as Record<string, unknown> | null;
  const organizationId = String(c.organizationId), userId = String(c.userId);

  if (body?.action === "cancel") {
    if (typeof body.serverId !== "string") return fail("server_not_found", 404);
    try {
      const out = await cancelManagedServer(organizationId, body.serverId, userId);
      return out.ok ? NextResponse.json({ ok: true }, { headers: noStore }) : fail(out.error, out.error === "server_not_found" ? 404 : 409);
    } catch { return fail("managed_servers_unavailable", 503); }
  }

  if (body?.action !== "create" && body?.action !== "renew") return fail("action_invalid", 400);
  // Off until the owner approves the price: nothing is offered and nothing can be bought.
  if (body.action === "renew" ? !renewable() : !available()) {
    const waitReason = body.action === "create" && billingReady() ? managedServersWaitReason() : null;
    return fail(waitReason ? "managed_servers_notice_period" : "managed_servers_not_available", 503, { message: waitReason ?? "V19-run servers are not available yet." });
  }
  if (!c.email) return fail("billing_email_required", 400);
  const key = req.headers.get("idempotency-key")?.trim() ?? "";
  if (!/^[A-Za-z0-9_-]{16,100}$/.test(key)) return fail("idempotency_key_required", 400);
  const correlationId = randomUUID();

  let intent;
  try {
    if (body.action === "create") {
      const name = typeof body.name === "string" ? body.name.trim().toLowerCase() : "";
      if (!validManagedServerName(name)) return fail("server_name_invalid", 422);
      if (!isManagedServerSize(body.size)) return fail("size_invalid", 422);
      intent = await createManagedServerIntent({ organizationId, userId, correlationId, idempotencyKey: `managed_server_${key}`, name, size: body.size, region: managedAwsConfig()!.region });
    } else {
      if (typeof body.serverId !== "string") return fail("server_not_found", 404);
      intent = await createManagedServerRenewal({ organizationId, userId, correlationId, idempotencyKey: `managed_server_${key}`, serverId: body.serverId });
    }
  } catch (e) {
    if (e instanceof ManagedServerIntentError) return fail(e.code, e.code === "server_not_found" ? 404 : 409);
    return fail("billing_storage_unavailable", 503);
  }
  const { purchase, server } = intent;
  if (purchase.status !== "pending" || purchase.stripeCheckoutSessionId) return fail("purchase_already_started", 409, { serverId: server.id, purchaseStatus: purchase.status });
  if (intent.created) {
    try {
      await auditRecord({ organizationId: organizationId as OrganizationId, actorUserId: userId as UserId, action: "managed_server.requested", outcome: "success", entityRef: `managed_server:${server.id}`, correlationId: correlationId as CorrelationId,
        detail: { kind: body.action, name: server.name, size: server.size, region: server.region, priceCents: purchase.pricePaidCents, purchaseId: purchase.id } });
    } catch { /* best-effort */ }
  }
  const size = managedServerSize(server.size as Parameters<typeof managedServerSize>[0]);
  const base = origin(req);
  const checkout = await createAddOnCheckoutSession({
    purchaseId: purchase.id, organizationId, email: c.email, sku: purchase.sku, displayName: `V19 server ${server.name} (${size.label}), ${MANAGED_SERVER.periodDays} days`,
    priceCents: purchase.pricePaidCents, idempotencyKey: `managed-server:${organizationId}:${key}`,
    successUrl: `${base}/control/hosting?v19_server=paid#v19-servers`, cancelUrl: `${base}/control/hosting?v19_server=cancelled#v19-servers`,
  });
  if (!checkout.ok || !checkout.url || !checkout.sessionId) {
    if (!checkout.ok && checkout.outcome === "not_dispatched") await markManagedServerCheckoutNotStarted(purchase.id);
    return fail("stripe_checkout_unavailable", 503, { serverId: server.id });
  }
  try {
    if (!(await bindManagedServerCheckout(purchase.id, organizationId, checkout.sessionId))) return fail("checkout_reconciliation_required", 409, { serverId: server.id });
  } catch {
    return fail("billing_storage_unavailable", 503, { serverId: server.id });
  }
  return NextResponse.json({ ok: true, url: checkout.url, serverId: server.id }, { headers: noStore });
}
