/**
 * Queues a status page event to every workspace whose webhook endpoints subscribe to it. Only
 * queues: the regular webhook delivery run sends, signs and retries, so a slow customer endpoint
 * can never hold up the status sampler or an admin request. Best-effort; never throws.
 * STATUS_WEBHOOKS=off pauses it.
 */
import "server-only";
import { prisma } from "@/lib/db";
import { logAudit } from "@/lib/security/auditLog";
import { dispatchWebhookEvent } from "@/lib/webhooks/dispatchWebhookEvent";
import { workspacesToNotify, type StatusWebhookKind } from "./statusWebhooks";

export async function queueStatusWebhooks(kind: StatusWebhookKind, data: Record<string, unknown>, ref: Record<string, unknown>): Promise<{ workspaces: number; queued: number; failed: number }> {
  const out = { workspaces: 0, queued: 0, failed: 0 };
  if (process.env.STATUS_WEBHOOKS === "off") return out;
  try {
    const endpoints = await prisma.webhookEndpoint.findMany({ where: { revokedAt: null }, select: { organizationId: true, subscribedEvents: true, revokedAt: true }, orderBy: { createdAt: "asc" }, take: 20_000 });
    const orgs = workspacesToNotify(endpoints, kind);
    out.workspaces = orgs.length;
    for (const organizationId of orgs) {
      try {
        const r = await dispatchWebhookEvent({ organizationId, eventKind: kind, data, fireImmediately: false });
        out.queued += r.enqueuedCount;
      } catch { out.failed++; }
    }
  } catch { return out; }
  if (out.workspaces > 0) {
    try { await logAudit({ action: "status_webhooks_queued", actor: "system", metadata: { kind, ...ref, ...out } }); } catch { /* best-effort */ }
  }
  return out;
}
