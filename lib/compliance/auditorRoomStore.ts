import "server-only";
import { randomUUID } from "node:crypto";
import { prisma } from "@/lib/db";
import { record as auditRecord } from "@/lib/audit/secureAudit";
import type { CorrelationId, OrganizationId, UserId } from "@/lib/domain/ids";
import { AUDITOR_ROOM } from "@/lib/billing/paidAddOns";
import { findAddOn } from "@/lib/billing/addOnCatalog";
import { isRegulatorFramework, type RegulatorFramework } from "./regulatorPack";
import { auditorRoomState, auditorRoomToken, closingDigest, neverOpenedRefund, roomExpiresAt, verifyAuditorRoomToken, type AuditorRoomState } from "./auditorRoom";

/** The secret the room links are signed with. */
export function auditorRoomSecret(): string {
  const s = process.env.AUDITOR_ROOM_SECRET ?? process.env.SHARE_LINK_SECRET ?? process.env.NEXTAUTH_SECRET;
  if (!s || s.length < 16) throw new Error("auditor_room_secret_missing");
  return s;
}

export interface AuditorRoomView {
  id: string; framework: RegulatorFramework; from: string; to: string; auditorLabel: string;
  state: AuditorRoomState; expiresAt: string | null; viewCount: number; lastViewedAt: string | null;
  createdAt: string; closedAt: string | null; closingDigest: string | null; link: string | null;
  /** Until when the owner can get the full price back because the auditor never opened the room; null when that no longer applies. */
  refundUntil: string | null;
}

type RoomRow = Awaited<ReturnType<typeof prisma.auditorRoom.findMany>>[number];
type PurchaseRow = { id: string; status: string; appliedAt: Date | null; refundedAmountCents: number; pricePaidCents: number } | null;

function view(room: RoomRow, purchase: PurchaseRow, now: Date, origin: string | null): AuditorRoomView {
  const state = auditorRoomState(room, purchase, now);
  let link: string | null = null;
  if (state === "open" && origin) { try { link = `${origin}/auditor/${auditorRoomToken(room.id, auditorRoomSecret())}`; } catch { link = null; } }
  return {
    id: room.id, framework: room.framework as RegulatorFramework, from: room.periodFrom.toISOString().slice(0, 10), to: room.periodTo.toISOString().slice(0, 10),
    auditorLabel: room.auditorLabel, state, expiresAt: roomExpiresAt(purchase)?.toISOString() ?? null, viewCount: room.viewCount,
    lastViewedAt: room.lastViewedAt?.toISOString() ?? null, createdAt: room.createdAt.toISOString(), closedAt: room.closedAt?.toISOString() ?? null,
    closingDigest: room.closingDigest, link,
    refundUntil: (() => { const r = neverOpenedRefund(room, purchase, now); return r.ok ? r.until.toISOString() : null; })(),
  };
}

async function purchasesFor(organizationId: string, ids: string[]) {
  if (!ids.length) return new Map<string, PurchaseRow>();
  const rows = await prisma.addOnPurchase.findMany({ where: { organizationId, id: { in: ids }, sku: AUDITOR_ROOM.sku }, select: { id: true, status: true, appliedAt: true, refundedAmountCents: true, pricePaidCents: true } });
  return new Map(rows.map((r) => [r.id, r] as const));
}

/** Rooms for a workspace, newest first, each with its derived state and (when open) its link. */
export async function listAuditorRooms(organizationId: string, origin: string | null, now = new Date()): Promise<AuditorRoomView[]> {
  const rooms = await prisma.auditorRoom.findMany({ where: { organizationId }, orderBy: { createdAt: "desc" }, take: 50 });
  const purchases = await purchasesFor(organizationId, rooms.map((r) => r.purchaseId));
  return rooms.map((r) => view(r, purchases.get(r.purchaseId) ?? null, now, origin));
}

/**
 * Records the purchase intent and the room together, so a paid checkout always has its room.
 * Idempotent on the caller's key: a retry returns the same purchase and room.
 */
export async function createAuditorRoomIntent(input: {
  organizationId: string; userId: string; correlationId: string; idempotencyKey: string;
  framework: RegulatorFramework; periodFrom: Date; periodTo: Date; auditorLabel: string;
}) {
  const addOn = findAddOn(AUDITOR_ROOM.sku);
  if (!addOn || addOn.category !== "services") throw new Error("auditor_room_sku_missing");
  return prisma.$transaction(async (tx) => {
    const existing = await tx.addOnPurchase.findUnique({ where: { organizationId_idempotencyKey: { organizationId: input.organizationId, idempotencyKey: input.idempotencyKey } } });
    if (existing) {
      if (existing.sku !== AUDITOR_ROOM.sku) throw new Error("idempotency_key_conflict");
      const room = await tx.auditorRoom.findUnique({ where: { purchaseId: existing.id } });
      if (!room) throw new Error("idempotency_key_conflict");
      return { purchase: existing, room, created: false };
    }
    const purchase = await tx.addOnPurchase.create({ data: {
      organizationId: input.organizationId, sku: addOn.sku, pricePaidCents: addOn.priceCents, deliveredAICreditsCents: 0, deliveredSeats: 0, deliveredConnectors: 0,
      validFor: addOn.validFor, periodMonth: new Date().toISOString().slice(0, 7), status: "pending", purchasedBy: input.userId,
      correlationId: input.correlationId, idempotencyKey: input.idempotencyKey,
    } });
    const room = await tx.auditorRoom.create({ data: {
      organizationId: input.organizationId, framework: input.framework, periodFrom: input.periodFrom, periodTo: input.periodTo,
      auditorLabel: input.auditorLabel, purchaseId: purchase.id, createdBy: input.userId,
    } });
    return { purchase, room, created: true };
  }, { isolationLevel: "Serializable" });
}

export async function bindAuditorRoomCheckout(purchaseId: string, organizationId: string, sessionId: string): Promise<boolean> {
  const bound = await prisma.addOnPurchase.updateMany({
    where: { id: purchaseId, organizationId, status: "pending", stripePaymentIntentId: null, OR: [{ stripeCheckoutSessionId: null }, { stripeCheckoutSessionId: sessionId }] },
    data: { stripeCheckoutSessionId: sessionId },
  });
  return bound.count === 1;
}

export async function markAuditorRoomCheckoutNotStarted(purchaseId: string): Promise<void> {
  await prisma.addOnPurchase.updateMany({ where: { id: purchaseId, status: "pending", stripeCheckoutSessionId: null }, data: { status: "failed" } }).catch(() => undefined);
}

/** Closes a room for good (owner or admin). The link stops working at once. */
export async function closeAuditorRoom(organizationId: string, roomId: string, userId: string, now = new Date()): Promise<{ ok: true; closingDigest: string } | { ok: false; error: "room_not_found" | "room_already_closed" }> {
  const room = await prisma.auditorRoom.findFirst({ where: { id: roomId, organizationId } });
  if (!room) return { ok: false, error: "room_not_found" };
  if (room.closedAt) return { ok: false, error: "room_already_closed" };
  const digest = closingDigest({ roomId: room.id, framework: room.framework, periodFrom: room.periodFrom.toISOString(), periodTo: room.periodTo.toISOString(), views: room.viewCount, packDigests: room.lastPackDigest ? [room.lastPackDigest] : [], closedAt: now.toISOString(), reason: "closed_by_owner" });
  const updated = await prisma.auditorRoom.updateMany({ where: { id: room.id, organizationId, closedAt: null }, data: { closedAt: now, closedBy: userId, closedReason: "closed_by_owner", closingDigest: digest } });
  if (updated.count !== 1) return { ok: false, error: "room_already_closed" };
  try {
    await auditRecord({ organizationId: organizationId as OrganizationId, actorUserId: userId as UserId, action: "auditor_room.closed", outcome: "success", entityRef: `auditor_room:${room.id}`, correlationId: randomUUID() as CorrelationId, detail: { framework: room.framework, views: room.viewCount, closingDigest: digest, reason: "closed_by_owner" } });
  } catch { /* best-effort */ }
  return { ok: true, closingDigest: digest };
}

/** Resolves a link token to an open room, or the reason it is not open. */
export async function openAuditorRoomByToken(token: string, now = new Date()) {
  let roomId: string | null = null;
  try { roomId = verifyAuditorRoomToken(token, auditorRoomSecret()); } catch { roomId = null; }
  if (!roomId) return { ok: false as const, state: "invalid" as const };
  const room = await prisma.auditorRoom.findUnique({ where: { id: roomId } });
  if (!room || !isRegulatorFramework(room.framework)) return { ok: false as const, state: "invalid" as const };
  const purchase = await prisma.addOnPurchase.findFirst({ where: { id: room.purchaseId, organizationId: room.organizationId, sku: AUDITOR_ROOM.sku }, select: { status: true, appliedAt: true, refundedAmountCents: true } });
  const state = auditorRoomState(room, purchase, now);
  if (state !== "open") return { ok: false as const, state };
  return { ok: true as const, room: { ...room, framework: room.framework as RegulatorFramework }, expiresAt: roomExpiresAt(purchase)! };
}

/** Counts a view and writes it to the customer's audit log. Best-effort: a view never fails on this. */
export async function recordAuditorRoomView(room: { id: string; organizationId: string; framework: string }, detail: { packDigest: string; sampleSize: number; seed: string; download: boolean }, now = new Date()): Promise<void> {
  try { await prisma.auditorRoom.update({ where: { id: room.id }, data: { viewCount: { increment: 1 }, lastViewedAt: now, lastPackDigest: detail.packDigest } }); } catch { /* best-effort */ }
  try {
    await auditRecord({ organizationId: room.organizationId as OrganizationId, action: "auditor_room.viewed", outcome: "success", entityRef: `auditor_room:${room.id}`, correlationId: randomUUID() as CorrelationId, detail: { framework: room.framework, ...detail } });
  } catch { /* best-effort */ }
}

export type NeverOpenedRefundResult =
  | { ok: true; amountCents: number }
  | { ok: false; error: "room_not_found" | "not_paid" | "already_refunded" | "opened" | "window_passed" | "refund_in_progress" | "payment_unavailable" };

/**
 * The "never opened" promise: refunds the full price of a room the auditor never opened. The room
 * is closed first, only if it still has no view, so the auditor can't open it while the money goes
 * back. If Stripe does not take the refund the room is put back as it was and nothing changes.
 * Stripe's idempotency key (one per purchase) makes a second click a no-op; the charge.refunded
 * webhook then records the refund on the purchase as for any other refund.
 */
export async function refundNeverOpenedAuditorRoom(organizationId: string, roomId: string, userId: string, now = new Date()): Promise<NeverOpenedRefundResult> {
  const room = await prisma.auditorRoom.findFirst({ where: { id: roomId, organizationId } });
  if (!room) return { ok: false, error: "room_not_found" };
  const purchase = await prisma.addOnPurchase.findFirst({ where: { id: room.purchaseId, organizationId, sku: AUDITOR_ROOM.sku }, select: { status: true, appliedAt: true, refundedAmountCents: true, pricePaidCents: true, stripePaymentIntentId: true } });
  const eligible = neverOpenedRefund(room, purchase, now);
  if (!eligible.ok) return { ok: false, error: eligible.reason };
  if (!purchase?.stripePaymentIntentId) return { ok: false, error: "payment_unavailable" };

  // Close the room only while it is still unopened (and not already being refunded).
  const wasClosed = { closedAt: room.closedAt, closedBy: room.closedBy, closedReason: room.closedReason, closingDigest: room.closingDigest };
  const digest = closingDigest({ roomId: room.id, framework: room.framework, periodFrom: room.periodFrom.toISOString(), periodTo: room.periodTo.toISOString(), views: 0, packDigests: [], closedAt: (room.closedAt ?? now).toISOString(), reason: "refunded" });
  const claimed = await prisma.auditorRoom.updateMany({
    where: { id: room.id, organizationId, viewCount: 0, NOT: { closedReason: "refunded" } },
    data: { closedAt: room.closedAt ?? now, closedBy: room.closedBy ?? userId, closedReason: "refunded", closingDigest: digest },
  });
  if (claimed.count !== 1) {
    const fresh = await prisma.auditorRoom.findFirst({ where: { id: room.id }, select: { viewCount: true } });
    return { ok: false, error: fresh && fresh.viewCount > 0 ? "opened" : "refund_in_progress" };
  }

  const refunded = await stripeRefund(purchase.stripePaymentIntentId, eligible.amountCents, { purchaseId: room.purchaseId, organizationId, userId });
  if (!refunded) {
    await prisma.auditorRoom.updateMany({ where: { id: room.id, closedReason: "refunded" }, data: wasClosed }).catch(() => undefined);
    return { ok: false, error: "payment_unavailable" };
  }
  try {
    await prisma.addOnPurchase.updateMany({
      where: { id: room.purchaseId, organizationId, refundedAmountCents: { lte: eligible.amountCents } },
      data: { status: "refunded", refundedAmountCents: eligible.amountCents, refundedAt: now },
    });
  } catch { /* the charge.refunded webhook records it too */ }
  try {
    await auditRecord({ organizationId: organizationId as OrganizationId, actorUserId: userId as UserId, action: "auditor_room.refunded", outcome: "success", entityRef: `auditor_room:${room.id}`, correlationId: randomUUID() as CorrelationId, detail: { framework: room.framework, amountCents: eligible.amountCents, reason: "never_opened", closingDigest: digest } });
  } catch { /* best-effort */ }
  return { ok: true, amountCents: eligible.amountCents };
}

async function stripeRefund(paymentIntentId: string, amountCents: number, meta: { purchaseId: string; organizationId: string; userId: string }): Promise<boolean> {
  const key = process.env.STRIPE_SECRET_KEY?.trim();
  if (!key) return false;
  try {
    const { default: Stripe } = await import("stripe");
    const stripe = new Stripe(key);
    const refund = await stripe.refunds.create(
      { payment_intent: paymentIntentId, amount: amountCents, reason: "requested_by_customer", metadata: { source: "v19_auditor_room_never_opened", purchaseId: meta.purchaseId, organizationId: meta.organizationId, requestedBy: meta.userId } },
      { idempotencyKey: `v19-auditor-room-refund-${meta.purchaseId}` },
    );
    return refund.status === "succeeded" || refund.status === "pending";
  } catch {
    return false;
  }
}
