import { randomUUID } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { currentContext } from "@/lib/auth/currentContext";
import { isAdminOrOwner } from "@/lib/auth/platformAdmin";
import { isSameOriginRequest } from "@/lib/auth/requestOrigin";
import { prisma } from "@/lib/db";
import { isSelfServiceBillingEnabled } from "@/lib/billing/publicPlanCatalog";
import { createAddOnCheckoutSession, creditCheckoutMode } from "@/lib/billing/stripeHelper";
import { auditRetention } from "@/lib/audit/retentionServer";
import { archiveGap, archiveOffer, archiveRenewEarly, archiveStatusText, SEALED_ARCHIVE, sealedArchiveOpenTo, sealedArchiveWaitReason } from "@/lib/audit/sealedArchive";
import { archiveAwsConfig, awsArchiveStore } from "@/lib/audit/sealedArchiveAws";
import {
  archivedObject, bindSealedArchiveCheckout, createSealedArchiveIntent, listArchivedWindows, markSealedArchiveCheckoutNotStarted,
  sealedArchiveAudit, sealedArchiveStatus,
} from "@/lib/audit/sealedArchiveStore";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const noStore = { "Cache-Control": "private, no-store" };
const origin = (req: NextRequest) => process.env.NEXT_PUBLIC_APP_URL?.trim() || req.nextUrl.origin;

/**
 * GET: archive status, how prominently to offer it (full / quiet / none) and the newest archived
 * windows. GET ?download=<sequence> (owner or admin): a five-minute link to one window's bundle.
 */
export async function GET(req: NextRequest) {
  const c = await currentContext();
  if (!c.isAuthenticated || !c.organizationId || !c.userId || !c.roles.length) return NextResponse.json({ ok: false, error: "workspace_membership_required" }, { status: 403, headers: noStore });
  const organizationId = String(c.organizationId);
  const admin = isAdminOrOwner({ email: c.email, roles: c.roles });

  const download = req.nextUrl.searchParams.get("download");
  if (download !== null) {
    if (!admin) return NextResponse.json({ ok: false, error: "workspace_owner_required" }, { status: 403, headers: noStore });
    const sequence = Number(download);
    if (!Number.isInteger(sequence) || sequence < 1) return NextResponse.json({ ok: false, error: "invalid_window" }, { status: 400, headers: noStore });
    const cfg = archiveAwsConfig();
    const obj = await archivedObject(organizationId, sequence).catch(() => null);
    if (!obj) return NextResponse.json({ ok: false, error: "window_not_archived" }, { status: 404, headers: noStore });
    if (!cfg) return NextResponse.json({ ok: false, error: "archive_unavailable" }, { status: 503, headers: noStore });
    try {
      const url = await awsArchiveStore(cfg).downloadUrl(obj.objectKey, obj.versionId, `v19-seal-${sequence}.json.gz`);
      await sealedArchiveAudit(organizationId, "sealed_archive.downloaded", { sequence, sealHash: obj.sealHash }, String(c.userId));
      return NextResponse.json({ ok: true, url, bundleSha256: obj.bundleSha256 }, { headers: noStore });
    } catch {
      return NextResponse.json({ ok: false, error: "archive_unavailable" }, { status: 503, headers: noStore });
    }
  }

  try {
    const [status, list, retention, enabledStreams] = await Promise.all([
      sealedArchiveStatus(organizationId),
      listArchivedWindows(organizationId),
      auditRetention.view(organizationId).catch(() => null),
      prisma.auditStream.count({ where: { organizationId, enabled: true } }).catch(() => 0),
    ]);
    const live = sealedArchiveOpenTo(status.state);
    const waitReason = admin && isSelfServiceBillingEnabled() && creditCheckoutMode() ? sealedArchiveWaitReason(status.state) : null;
    const offer = admin && live && isSelfServiceBillingEnabled() && creditCheckoutMode()
      ? archiveOffer({ live, state: status.state, retentionDays: retention?.policy.retentionDays ?? null, stoppedBy: retention?.next.stoppedBy ?? "", enabledStreams })
      : "none";
    const gap = offer === "full" ? archiveGap({ retentionDays: retention?.policy.retentionDays ?? null, stoppedBy: retention?.next.stoppedBy ?? "", cutoff: retention?.next.cutoff ?? null, enabledStreams }) : null;
    // From the 14-day reminder on, a running year can be renewed early; the new year starts where this one ends.
    const renewEarly = admin && live && isSelfServiceBillingEnabled() && Boolean(creditCheckoutMode()) && archiveRenewEarly(status.state, status.activeUntil);
    return NextResponse.json({
      ok: true, live, waitReason, offer, gap, renewEarly, state: status.state, activeUntil: status.activeUntil?.toISOString() ?? null, statusText: archiveStatusText(status.state, status.activeUntil),
      priceCents: SEALED_ARCHIVE.priceCents, retainYears: SEALED_ARCHIVE.retainYears, canDownload: admin, ...list,
    }, { headers: noStore });
  } catch {
    return NextResponse.json({ ok: false, error: "archive_unavailable" }, { status: 503, headers: noStore });
  }
}

/** POST with an Idempotency-Key header: starts a one-time card checkout for 12 months of archiving. */
export async function POST(req: NextRequest) {
  if (!isSameOriginRequest(req)) return NextResponse.json({ ok: false, error: "invalid_request_origin" }, { status: 403, headers: noStore });
  const c = await currentContext();
  if (!c.isAuthenticated || !c.organizationId || !c.userId) return NextResponse.json({ ok: false, error: "auth_required" }, { status: 401, headers: noStore });
  if (!isAdminOrOwner({ email: c.email, roles: c.roles })) return NextResponse.json({ ok: false, error: "workspace_owner_required" }, { status: 403, headers: noStore });
  // Off until the owner approves the price: nothing is offered and nothing can be bought.
  // A workspace that has bought before can renew during AWS's notice period; a new one waits.
  let archiveState: Awaited<ReturnType<typeof sealedArchiveStatus>>["state"];
  try { archiveState = (await sealedArchiveStatus(String(c.organizationId))).state; } catch { return NextResponse.json({ ok: false, error: "archive_unavailable" }, { status: 503, headers: noStore }); }
  if (!sealedArchiveOpenTo(archiveState) || !isSelfServiceBillingEnabled() || !creditCheckoutMode()) {
    const waitReason = isSelfServiceBillingEnabled() && creditCheckoutMode() ? sealedArchiveWaitReason(archiveState) : null;
    return NextResponse.json({ ok: false, error: waitReason ? "sealed_archive_notice_period" : "sealed_archive_not_available", message: waitReason ?? "The sealed archive is not available yet." }, { status: 503, headers: noStore });
  }
  if (!c.email) return NextResponse.json({ ok: false, error: "billing_email_required" }, { status: 400, headers: noStore });
  const idempotencyKey = req.headers.get("idempotency-key")?.trim() ?? "";
  if (!/^[A-Za-z0-9_-]{16,100}$/.test(idempotencyKey)) return NextResponse.json({ ok: false, error: "idempotency_key_required" }, { status: 400, headers: noStore });
  const organizationId = String(c.organizationId), userId = String(c.userId), correlationId = randomUUID();

  let intent;
  try {
    intent = await createSealedArchiveIntent({ organizationId, userId, correlationId, idempotencyKey: `sealed_archive_${idempotencyKey}` });
  } catch (e) {
    if (e instanceof Error && e.message === "idempotency_key_conflict") return NextResponse.json({ ok: false, error: "idempotency_key_conflict" }, { status: 409, headers: noStore });
    return NextResponse.json({ ok: false, error: "billing_storage_unavailable" }, { status: 503, headers: noStore });
  }
  const { purchase } = intent;
  if (purchase.status !== "pending" || purchase.stripeCheckoutSessionId) return NextResponse.json({ ok: false, error: "purchase_already_started", purchaseStatus: purchase.status }, { status: 409, headers: noStore });
  if (intent.created) await sealedArchiveAudit(organizationId, "sealed_archive.requested", { priceCents: purchase.pricePaidCents, purchaseId: purchase.id }, userId);
  const base = origin(req);
  const checkout = await createAddOnCheckoutSession({
    purchaseId: purchase.id, organizationId, email: c.email, sku: purchase.sku, displayName: "Sealed 7-year archive · 12 months",
    priceCents: purchase.pricePaidCents, idempotencyKey: `sealed-archive:${organizationId}:${idempotencyKey}`,
    successUrl: `${base}/control/audit-security?sealed_archive=paid#sealed-archive`, cancelUrl: `${base}/control/audit-security?sealed_archive=cancelled#sealed-archive`,
  });
  if (!checkout.ok || !checkout.url || !checkout.sessionId) {
    if (!checkout.ok && checkout.outcome === "not_dispatched") await markSealedArchiveCheckoutNotStarted(purchase.id);
    return NextResponse.json({ ok: false, error: "stripe_checkout_unavailable" }, { status: 503, headers: noStore });
  }
  try {
    if (!(await bindSealedArchiveCheckout(purchase.id, organizationId, checkout.sessionId))) return NextResponse.json({ ok: false, error: "checkout_reconciliation_required" }, { status: 409, headers: noStore });
  } catch {
    return NextResponse.json({ ok: false, error: "billing_storage_unavailable" }, { status: 503, headers: noStore });
  }
  return NextResponse.json({ ok: true, url: checkout.url }, { headers: noStore });
}
