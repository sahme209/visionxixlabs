/**
 * Reads what the cockpit shows about SCIM provisioning: the health verdict, counts and the last
 * few directory changes. Read-only; an unreadable table returns null so the page still renders.
 */
import "server-only";

import { prisma } from "@/lib/db";
import { provisioningHealth, SCIM_AUDIT_LABELS, type ProvisioningHealth } from "./provisioningHealth";

export interface ProvisioningChange { at: Date; label: string; who: string | null }

export interface ProvisioningStatus {
  health: ProvisioningHealth;
  activePeople: number;
  deprovisionedPeople: number;
  recent: ProvisioningChange[];
}

export async function readProvisioningStatus(organizationId: string, now = new Date()): Promise<ProvisioningStatus | null> {
  try {
    const live = { organizationId, deletedAt: null };
    const [activePeople, deprovisionedPeople, lastChange, keys, audits] = await Promise.all([
      prisma.scimProvisionedIdentity.count({ where: { ...live, scimActive: true } }),
      prisma.scimProvisionedIdentity.count({ where: { organizationId, OR: [{ scimActive: false }, { deletedAt: { not: null } }] } }),
      prisma.scimProvisionedIdentity.findFirst({ where: { organizationId }, orderBy: { lastSyncedAt: "desc" }, select: { lastSyncedAt: true } }),
      prisma.apiKey.findMany({ where: { organizationId }, select: { name: true, scopes: true, expiresAt: true, revokedAt: true, lastUsedAt: true } }),
      prisma.secureAuditRecord.findMany({
        where: { organizationId, action: { in: Object.keys(SCIM_AUDIT_LABELS) } },
        orderBy: { occurredAt: "desc" }, take: 6, select: { action: true, occurredAt: true, entityRef: true },
      }),
    ]);
    const ids = audits.map((a) => a.entityRef?.startsWith("scim_identity:") ? a.entityRef.slice("scim_identity:".length) : null).filter((x): x is string => !!x);
    const people = ids.length
      ? await prisma.scimProvisionedIdentity.findMany({ where: { organizationId, id: { in: ids } }, select: { id: true, email: true } })
      : [];
    const emailById = new Map(people.map((p) => [p.id, p.email]));
    return {
      health: provisioningHealth({ keys, activePeople, deprovisionedPeople, lastChangeAt: lastChange?.lastSyncedAt ?? null, now }),
      activePeople,
      deprovisionedPeople,
      recent: audits.map((a) => ({
        at: a.occurredAt,
        label: SCIM_AUDIT_LABELS[a.action] ?? a.action,
        who: a.entityRef?.startsWith("scim_identity:") ? emailById.get(a.entityRef.slice("scim_identity:".length)) ?? null : null,
      })),
    };
  } catch {
    return null;
  }
}
