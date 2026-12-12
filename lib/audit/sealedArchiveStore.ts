import "server-only";
import { randomUUID } from "node:crypto";
import { prisma } from "@/lib/db";
import { record as auditRecord, type AuditAction } from "@/lib/audit/secureAudit";
import type { CorrelationId, OrganizationId, UserId } from "@/lib/domain/ids";
import { findAddOn } from "@/lib/billing/addOnCatalog";
import { sendSupportEmail } from "@/lib/supportAgent/tools.server";
import { dispatchWebhookEvent } from "@/lib/webhooks/dispatchWebhookEvent";
import { SEALABLE_EVENT_SELECT, SEALABLE_RECORD_SELECT, type SealableEvent, type SealableRecord, type SealRecord } from "./sealKernel";
import { archiveObjectKey, archiveStatus, buildArchiveBundle, planArchive, retainUntil, SEALED_ARCHIVE, type ArchivePurchase, type ArchiveState } from "./sealedArchive";
import type { ArchiveStore } from "./sealedArchiveAws";

/** IO boundary for the sealed 7-year archive. Composes the pure kernel with Prisma and the bucket. */

const DAY_MS = 86_400_000;
const PURCHASE_SELECT = { status: true, appliedAt: true, refundedAmountCents: true } as const;

async function purchases(organizationId: string): Promise<ArchivePurchase[]> {
  return prisma.addOnPurchase.findMany({ where: { organizationId, sku: SEALED_ARCHIVE.sku, status: "paid" }, select: PURCHASE_SELECT, take: 200 });
}

export async function sealedArchiveStatus(organizationId: string, now = new Date()): Promise<{ state: ArchiveState; activeUntil: Date | null }> {
  return archiveStatus(await purchases(organizationId), now);
}

export interface ArchivedWindowView { sequence: number; sealHash: string; eventCount: number; recordCount: number; sizeBytes: number; archivedAt: string; retainUntil: string; bundleSha256: string }

export async function listArchivedWindows(organizationId: string, take = 20): Promise<{ total: number; windows: ArchivedWindowView[] }> {
  const [total, rows] = await Promise.all([
    prisma.sealedArchiveObject.count({ where: { organizationId } }),
    prisma.sealedArchiveObject.findMany({ where: { organizationId }, orderBy: { sequence: "desc" }, take }),
  ]);
  return { total, windows: rows.map((r) => ({ sequence: r.sequence, sealHash: r.sealHash, eventCount: r.eventCount, recordCount: r.recordCount, sizeBytes: r.sizeBytes, archivedAt: r.archivedAt.toISOString(), retainUntil: r.retainUntil.toISOString(), bundleSha256: r.bundleSha256 })) };
}

export async function archivedObject(organizationId: string, sequence: number) {
  return prisma.sealedArchiveObject.findUnique({ where: { organizationId_sequence: { organizationId, sequence } } });
}

/** Records a pending purchase for one paid year. Idempotent on the caller's key. */
export async function createSealedArchiveIntent(input: { organizationId: string; userId: string; correlationId: string; idempotencyKey: string }) {
  const addOn = findAddOn(SEALED_ARCHIVE.sku);
  if (!addOn || addOn.category !== "services") throw new Error("sealed_archive_sku_missing");
  const existing = await prisma.addOnPurchase.findUnique({ where: { organizationId_idempotencyKey: { organizationId: input.organizationId, idempotencyKey: input.idempotencyKey } } });
  if (existing) {
    if (existing.sku !== SEALED_ARCHIVE.sku) throw new Error("idempotency_key_conflict");
    return { purchase: existing, created: false };
  }
  const purchase = await prisma.addOnPurchase.create({ data: {
    organizationId: input.organizationId, sku: addOn.sku, pricePaidCents: addOn.priceCents, deliveredAICreditsCents: 0, deliveredSeats: 0, deliveredConnectors: 0,
    validFor: addOn.validFor, periodMonth: new Date().toISOString().slice(0, 7), status: "pending", purchasedBy: input.userId,
    correlationId: input.correlationId, idempotencyKey: input.idempotencyKey,
  } });
  return { purchase, created: true };
}

export async function bindSealedArchiveCheckout(purchaseId: string, organizationId: string, sessionId: string): Promise<boolean> {
  const bound = await prisma.addOnPurchase.updateMany({
    where: { id: purchaseId, organizationId, sku: SEALED_ARCHIVE.sku, status: "pending", stripePaymentIntentId: null, OR: [{ stripeCheckoutSessionId: null }, { stripeCheckoutSessionId: sessionId }] },
    data: { stripeCheckoutSessionId: sessionId },
  });
  return bound.count === 1;
}

export async function markSealedArchiveCheckoutNotStarted(purchaseId: string): Promise<void> {
  await prisma.addOnPurchase.updateMany({ where: { id: purchaseId, sku: SEALED_ARCHIVE.sku, status: "pending", stripeCheckoutSessionId: null }, data: { status: "failed" } }).catch(() => undefined);
}

export async function sealedArchiveAudit(organizationId: string, action: AuditAction, detail: Record<string, unknown>, actorUserId?: string, outcome: "success" | "failure" = "success"): Promise<void> {
  try {
    await auditRecord({ organizationId: organizationId as OrganizationId, ...(actorUserId ? { actorUserId: actorUserId as UserId } : {}), action, outcome, entityRef: `sealed_archive:${organizationId}`, correlationId: randomUUID() as CorrelationId, detail });
  } catch { /* best-effort */ }
}

export interface ArchiveOrgResult { archived: number; refused: number; alreadyRemoved: number; failed: number }

/**
 * Archives the windows due for one workspace, oldest first. A window that no longer matches its seal
 * is refused, reported to the workspace's integrity webhook and never archived as if it were genuine.
 */
export async function archiveOrganization(organizationId: string, store: ArchiveStore, now = new Date()): Promise<ArchiveOrgResult> {
  const result: ArchiveOrgResult = { archived: 0, refused: 0, alreadyRemoved: 0, failed: 0 };
  const { state } = await sealedArchiveStatus(organizationId, now);
  if (state !== "active") return result;
  const [seals, archivedRows] = await Promise.all([
    prisma.auditSeal.findMany({ where: { organizationId }, select: { sequence: true, purgedAt: true, createdAt: true }, orderBy: { sequence: "asc" }, take: 10_000 }),
    prisma.sealedArchiveObject.findMany({ where: { organizationId }, select: { sequence: true }, take: 10_000 }),
  ]);
  const plan = planArchive({ state, seals, archived: new Set(archivedRows.map((r) => r.sequence)) });
  result.alreadyRemoved = plan.alreadyRemoved;
  for (const sequence of plan.archive) {
    const seal = await prisma.auditSeal.findUnique({ where: { organizationId_sequence: { organizationId, sequence } } }) as unknown as SealRecord | null;
    if (!seal) continue;
    const [events, records] = await Promise.all([
      prisma.auditEvent.findMany({ where: { organizationId, createdAt: { gt: seal.fromCreatedAt, lte: seal.toCreatedAt } }, select: SEALABLE_EVENT_SELECT, orderBy: [{ createdAt: "asc" }, { id: "asc" }] }) as Promise<SealableEvent[]>,
      seal.version === 2
        ? prisma.secureAuditRecord.findMany({ where: { organizationId, createdAt: { gt: seal.fromCreatedAt, lte: seal.toCreatedAt } }, select: SEALABLE_RECORD_SELECT, orderBy: [{ createdAt: "asc" }, { id: "asc" }] }) as Promise<SealableRecord[]>
        : Promise.resolve([] as SealableRecord[]),
    ]);
    const bundle = buildArchiveBundle(seal, events, records, now);
    if (!bundle.ok) {
      result.refused += 1;
      await sealedArchiveAudit(organizationId, "sealed_archive.refused", { sequence, reason: bundle.error }, undefined, "failure");
      try { await dispatchWebhookEvent({ organizationId, eventKind: "audit.integrity_failed", data: { failedSeals: [{ sequence, status: bundle.error }], source: "sealed_archive" }, fireImmediately: true }); } catch { /* best-effort */ }
      break; // later windows wait: the chain must be looked at first.
    }
    const key = archiveObjectKey(organizationId, sequence, seal.sealHash);
    const lockedUntil = retainUntil(seal.toCreatedAt, now);
    try {
      const put = await store.put({ key, body: bundle.body, retainUntil: lockedUntil });
      await prisma.sealedArchiveObject.create({ data: {
        organizationId, sequence, sealHash: seal.sealHash, objectKey: key, bundleSha256: bundle.sha256, sizeBytes: put.sizeBytes,
        eventCount: events.length, recordCount: records.length, retainUntil: lockedUntil, versionId: put.versionId, archivedAt: now,
      } });
      result.archived += 1;
    } catch {
      // Nothing recorded, so the window is tried again next run. A write that reached the bucket
      // but not the database is refused by IfNoneMatch next time and shows up as failed.
      result.failed += 1;
      break;
    }
  }
  if (result.archived) await sealedArchiveAudit(organizationId, "sealed_archive.archived", { windows: result.archived, alreadyRemoved: result.alreadyRemoved });
  return result;
}

const appUrl = () => process.env.NEXT_PUBLIC_APP_URL?.trim() || "https://visionxixlabs.com";

/** One reminder per paid run, 14 days before it ends. Nothing renews on its own. */
async function maybeRemind(organizationId: string, activeUntil: Date, now: Date): Promise<boolean> {
  if (activeUntil.getTime() - now.getTime() > SEALED_ARCHIVE.reminderDays * DAY_MS) return false;
  const marker = `sealed_archive:${organizationId}:${activeUntil.toISOString().slice(0, 10)}`;
  const sent = await prisma.secureAuditRecord.findFirst({ where: { organizationId, action: "sealed_archive.reminder_sent", entityRef: marker }, select: { id: true } });
  if (sent) return false;
  const members = await prisma.orgMembership.findMany({ where: { organizationId, acceptedAt: { not: null }, role: { in: ["owner", "admin", "finance_viewer"] } }, select: { userId: true } });
  const users = members.length ? await prisma.user.findMany({ where: { id: { in: members.map((m) => m.userId) } }, select: { email: true } }) : [];
  const day = activeUntil.toISOString().slice(0, 10);
  const text = [
    `Your V19 sealed archive is paid until ${day}.`,
    `Nothing renews on its own. Every window already archived stays locked for its seven years either way.`,
    `To keep archiving new windows, renew in V19 → Audit & security → Streams & retention ($${SEALED_ARCHIVE.priceCents / 100} for 12 more months): ${appUrl()}/control/audit-security#sealed-archive`,
    `Or stream your audit trail to your own bucket for free: ${appUrl()}/control/audit-security#audit-streams`,
  ].join("\n\n");
  let delivered = 0;
  for (const u of users) {
    try { if (await sendSupportEmail({ to: u.email, subject: `Your V19 sealed archive is paid until ${day}`, text })) delivered += 1; } catch { /* next address */ }
  }
  if (!delivered) return false;
  try {
    await auditRecord({ organizationId: organizationId as OrganizationId, action: "sealed_archive.reminder_sent", outcome: "success", entityRef: marker, correlationId: randomUUID() as CorrelationId, detail: { activeUntil: activeUntil.toISOString(), recipients: delivered } });
  } catch { /* best-effort */ }
  return true;
}

export interface ArchiveRunResult { workspaces: number; archived: number; refused: number; failed: number; reminded: number; deferred: number; notConfigured: boolean }

/** The hourly run stops starting new workspaces after this, inside the route's 300 s limit; the rest go next hour. */
export const SEALED_ARCHIVE_RUN_BUDGET_MS = 240_000;

/** Hourly: archives due windows for every workspace with a paid year, and sends renewal reminders. */
export async function runSealedArchive(store: ArchiveStore | null, now = new Date(), clock: () => number = Date.now): Promise<ArchiveRunResult> {
  const startedAt = clock();
  const out: ArchiveRunResult = { workspaces: 0, archived: 0, refused: 0, failed: 0, reminded: 0, deferred: 0, notConfigured: store === null };
  const since = new Date(now.getTime() - (SEALED_ARCHIVE.periodDays * 3) * DAY_MS);
  const orgs = await prisma.addOnPurchase.findMany({ where: { sku: SEALED_ARCHIVE.sku, status: "paid", appliedAt: { gte: since } }, select: { organizationId: true }, distinct: ["organizationId"], take: 1_000 });
  // Random order, so a run cut short by its time budget leaves different workspaces for the next hour.
  const queue = orgs.map((o) => o.organizationId);
  for (let i = queue.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [queue[i], queue[j]] = [queue[j], queue[i]]; }
  for (const organizationId of queue) {
    if (clock() - startedAt > SEALED_ARCHIVE_RUN_BUDGET_MS) { out.deferred += 1; continue; }
    // One workspace whose status can't be read is counted and skipped; the others still archive.
    let status: { state: ArchiveState; activeUntil: Date | null };
    try { status = await sealedArchiveStatus(organizationId, now); } catch { out.failed += 1; continue; }
    if (status.state !== "active") continue;
    out.workspaces += 1;
    try { if (status.activeUntil && await maybeRemind(organizationId, status.activeUntil, now)) out.reminded += 1; } catch { /* next run */ }
    if (!store) continue;
    try {
      const r = await archiveOrganization(organizationId, store, now);
      out.archived += r.archived; out.refused += r.refused; out.failed += r.failed;
    } catch { out.failed += 1; }
  }
  return out;
}
