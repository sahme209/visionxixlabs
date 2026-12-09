/**
 * Queues a status page event to every workspace whose webhook endpoints subscribe to it. Only
 * queues: the regular webhook delivery run sends, signs and retries, so a slow customer endpoint
 * can never hold up the status sampler or an admin request. Best-effort; never throws.
 * STATUS_WEBHOOKS=off pauses it.
 *
 * Endpoints are read page by page, so no workspace is left out because of a row cap. A read that
 * fails is never reported as "nobody subscribes": the result says `unread`, the workspaces read
 * before the failure are still queued, and the audit log records `status_webhooks_unread`.
 * Workspaces beyond STATUS_WEBHOOK_ORG_MAX are counted as `skipped`, never silently dropped.
 */
import "server-only";
import { prisma } from "@/lib/db";
import { logAudit } from "@/lib/security/auditLog";
import { dispatchWebhookEvent } from "@/lib/webhooks/dispatchWebhookEvent";
import { workspacesToNotify, type StatusWebhookKind } from "./statusWebhooks";

export const STATUS_WEBHOOK_PAGE = 1_000;

/** `skipped`: subscribed workspaces beyond STATUS_WEBHOOK_ORG_MAX that this event was not queued for. */
export interface StatusWebhookQueueResult { workspaces: number; queued: number; failed: number; skipped: number; unread: boolean }

type EndpointRow = { id: string; organizationId: string; subscribedEvents: unknown; revokedAt: Date | null };

async function readEndpoints(): Promise<{ rows: EndpointRow[]; unread: boolean }> {
  const rows: EndpointRow[] = [];
  let cursor: string | undefined;
  for (;;) {
    let page: EndpointRow[];
    try {
      page = await prisma.webhookEndpoint.findMany({
        where: { revokedAt: null },
        select: { id: true, organizationId: true, subscribedEvents: true, revokedAt: true },
        orderBy: { id: "asc" },
        take: STATUS_WEBHOOK_PAGE,
        ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
      });
    } catch {
      return { rows, unread: true };
    }
    if (!Array.isArray(page)) return { rows, unread: true };
    rows.push(...page);
    if (page.length < STATUS_WEBHOOK_PAGE) return { rows, unread: false };
    cursor = page[page.length - 1].id;
  }
}

export async function queueStatusWebhooks(kind: StatusWebhookKind, data: Record<string, unknown>, ref: Record<string, unknown>): Promise<StatusWebhookQueueResult> {
  const out: StatusWebhookQueueResult = { workspaces: 0, queued: 0, failed: 0, skipped: 0, unread: false };
  if (process.env.STATUS_WEBHOOKS === "off") return out;
  const { rows, unread } = await readEndpoints();
  out.unread = unread;
  const orgs = workspacesToNotify(rows, kind);
  out.workspaces = orgs.length;
  out.skipped = workspacesToNotify(rows, kind, Number.POSITIVE_INFINITY).length - orgs.length;
  for (const organizationId of orgs) {
    try {
      const r = await dispatchWebhookEvent({ organizationId, eventKind: kind, data, fireImmediately: false });
      out.queued += r.enqueuedCount;
    } catch { out.failed++; }
  }
  if (unread) {
    try { await logAudit({ action: "status_webhooks_unread", actor: "system", metadata: { kind, ...ref, workspaces: out.workspaces, queued: out.queued, failed: out.failed, skipped: out.skipped } }); } catch { /* best-effort */ }
  } else if (out.workspaces > 0) {
    try { await logAudit({ action: "status_webhooks_queued", actor: "system", metadata: { kind, ...ref, workspaces: out.workspaces, queued: out.queued, failed: out.failed, skipped: out.skipped } }); } catch { /* best-effort */ }
  }
  return out;
}
