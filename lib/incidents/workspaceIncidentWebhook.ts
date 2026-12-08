import "server-only";
import { randomBytes } from "node:crypto";
import { prisma } from "@/lib/db";
import { decryptSecretValue, encryptSecretValue } from "@/lib/security/customerKeyServer";
import { incidentWebhookContext } from "@/lib/incidents/incidentWebhookContext";

/** Providers a workspace can connect for incident auto-freeze. */
export const INCIDENT_WEBHOOK_PROVIDERS = ["pagerduty", "opsgenie"] as const;
export type IncidentWebhookProvider = (typeof INCIDENT_WEBHOOK_PROVIDERS)[number];
export const isIncidentWebhookProvider = (v: unknown): v is IncidentWebhookProvider => typeof v === "string" && (INCIDENT_WEBHOOK_PROVIDERS as readonly string[]).includes(v);
export const ENDPOINT_ID_PATTERN = /^iwh_[A-Za-z0-9_-]{24,64}$/;

const context = (id: string, organizationId: string) => incidentWebhookContext(organizationId, id);

/**
 * Create an endpoint. secret: the signing secret your incident tool shows (PagerDuty generates
 * one per webhook subscription), or omit it and V19 generates one to configure in the tool.
 */
export async function createIncidentWebhook(input: { organizationId: string; provider: IncidentWebhookProvider; secret?: string; actorId: string }) {
  const id = `iwh_${randomBytes(18).toString("base64url")}`;
  const secret = input.secret?.trim() || randomBytes(32).toString("hex");
  await prisma.workspaceIncidentWebhook.create({ data: { id, organizationId: input.organizationId, provider: input.provider, encryptedSecret: await encryptSecretValue(input.organizationId, secret, context(id, input.organizationId)), createdBy: input.actorId } });
  return { id, provider: input.provider, secret, generated: !input.secret?.trim() };
}

export async function listIncidentWebhooks(organizationId: string) {
  const rows = await prisma.workspaceIncidentWebhook.findMany({ where: { organizationId, revokedAt: null }, orderBy: { createdAt: "asc" }, take: 20, select: { id: true, provider: true, createdAt: true, lastReceivedAt: true } });
  return rows.map((r) => ({ id: r.id, provider: r.provider, createdAt: r.createdAt.toISOString(), lastReceivedAt: r.lastReceivedAt?.toISOString() ?? null }));
}

/** Replace an endpoint's signing secret (PagerDuty shows its secret only after the URL is added). */
export async function setIncidentWebhookSecret(organizationId: string, id: string, secret: string): Promise<boolean> {
  const r = await prisma.workspaceIncidentWebhook.updateMany({ where: { id, organizationId, revokedAt: null }, data: { encryptedSecret: await encryptSecretValue(organizationId, secret.trim(), context(id, organizationId)) } });
  return r.count === 1;
}

export async function revokeIncidentWebhook(organizationId: string, id: string): Promise<boolean> {
  const r = await prisma.workspaceIncidentWebhook.updateMany({ where: { id, organizationId, revokedAt: null }, data: { revokedAt: new Date() } });
  return r.count === 1;
}

/** The active endpoint and its secret, for verifying a delivery. Null when unknown or revoked. */
export async function resolveIncidentWebhook(id: string, provider: string): Promise<{ organizationId: string; secret: string } | null> {
  if (!ENDPOINT_ID_PATTERN.test(id)) return null;
  const row = await prisma.workspaceIncidentWebhook.findUnique({ where: { id }, select: { organizationId: true, provider: true, encryptedSecret: true, revokedAt: true } });
  if (!row || row.revokedAt || row.provider !== provider) return null;
  return { organizationId: row.organizationId, secret: await decryptSecretValue(row.organizationId, row.encryptedSecret, context(id, row.organizationId)) };
}

export async function markIncidentWebhookReceived(id: string): Promise<void> {
  await prisma.workspaceIncidentWebhook.updateMany({ where: { id, revokedAt: null }, data: { lastReceivedAt: new Date() } }).catch(() => undefined);
}
