import "server-only";

import { prisma } from "@/lib/db";
import { HEALTH_DAYS, type WhFacts } from "./webhookHealth";

const LIMIT = 5000;

/** Subscribed events as stored (a JSON array of strings); anything else is read as none. */
export function parseEvents(raw: unknown): string[] {
  return Array.isArray(raw) ? raw.filter((k): k is string => typeof k === "string") : [];
}

/**
 * Facts for webhook health (lib/webhooks/webhookHealth.ts). Never throws: null when webhooks or deliveries
 * can't be read (the panel is then hidden, never shown as fine). Revoked webhooks and test deliveries are left out.
 */
export async function readWebhookHealthFacts(organizationId: string, now = new Date()): Promise<WhFacts | null> {
  try {
    const since = new Date(now.getTime() - HEALTH_DAYS * 86_400_000);
    const endpoints = await prisma.webhookEndpoint.findMany({ where: { organizationId, revokedAt: null }, orderBy: { createdAt: "desc" }, take: 50, select: { id: true, name: true, subscribedEvents: true, consecutiveFailures: true, autoDisableThreshold: true } });
    const deliveries = endpoints.length
      ? await prisma.webhookDelivery.findMany({ where: { organizationId, endpointId: { in: endpoints.map((e) => e.id) }, createdAt: { gte: since }, eventKind: { not: "webhook.ping" }, status: { in: ["delivered", "deadletter"] } }, orderBy: { createdAt: "desc" }, take: LIMIT, select: { endpointId: true, eventId: true, status: true, httpStatus: true, errorMessage: true, attemptedAt: true, respondedAt: true, createdAt: true } })
      : [];
    return { endpoints: endpoints.map((e) => ({ ...e, subscribedEvents: parseEvents(e.subscribedEvents) })), deliveries, capped: deliveries.length >= LIMIT };
  } catch {
    return null;
  }
}
