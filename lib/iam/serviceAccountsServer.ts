import "server-only";

import { randomBytes } from "node:crypto";
import { prisma } from "@/lib/db";
import { serviceAccountEmail, validateServiceAccount, type ServiceAccountRole } from "./serviceAccounts";

export type ServiceAccountView = { id: string; name: string; role: string; email: string; createdBy: string; createdAt: string; activeKeys: number };

function isMissingTable(e: unknown): boolean {
  return typeof e === "object" && e !== null && (e as { code?: string }).code === "P2021";
}

/** Active service accounts of a workspace. Null when unreadable; [] when the table isn't installed. */
export async function listServiceAccounts(organizationId: string): Promise<ServiceAccountView[] | null> {
  try {
    const rows = await prisma.workspaceServiceAccount.findMany({ where: { organizationId, disabledAt: null }, orderBy: { createdAt: "asc" }, take: 100 });
    if (rows.length === 0) return [];
    const [members, keys] = await Promise.all([
      prisma.orgMembership.findMany({ where: { organizationId, userId: { in: rows.map((r) => r.userId) } }, select: { userId: true, role: true } }),
      prisma.apiKey.groupBy({ by: ["createdBy"], where: { organizationId, revokedAt: null, createdBy: { in: rows.map((r) => serviceAccountEmail(r.id)) }, OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] }, _count: { _all: true } }),
    ]);
    const roleOf = new Map(members.map((m) => [m.userId, String(m.role)]));
    const keysOf = new Map(keys.map((k) => [k.createdBy, k._count._all]));
    return rows.map((r) => ({ id: r.id, name: r.name, role: roleOf.get(r.userId) ?? "removed", email: serviceAccountEmail(r.id), createdBy: r.createdBy, createdAt: r.createdAt.toISOString(), activeKeys: keysOf.get(serviceAccountEmail(r.id)) ?? 0 }));
  } catch (e) {
    return isMissingTable(e) ? [] : null;
  }
}

/** The key owner address for an active service account of this workspace; null when there is none. */
export async function serviceAccountOwnerEmail(organizationId: string, id: string): Promise<string | null | undefined> {
  try {
    const row = await prisma.workspaceServiceAccount.findFirst({ where: { id, organizationId, disabledAt: null }, select: { id: true, userId: true } });
    if (!row) return null;
    const member = await prisma.orgMembership.findFirst({ where: { organizationId, userId: row.userId, acceptedAt: { not: null } }, select: { id: true } });
    return member ? serviceAccountEmail(row.id) : null;
  } catch {
    return undefined;
  }
}

export async function createServiceAccount(organizationId: string, raw: { name?: unknown; role?: unknown }, actorEmail: string) {
  const existing = await prisma.workspaceServiceAccount.findMany({ where: { organizationId, disabledAt: null }, select: { name: true } });
  const decision = validateServiceAccount(raw, { names: existing.map((e) => e.name), active: existing.length });
  if (!decision.ok) return decision;
  const created = await prisma.$transaction(async (tx) => {
    const id = `sa${randomBytes(10).toString("hex")}`;
    const user = await tx.user.create({ data: { email: serviceAccountEmail(id), name: `${decision.value.name} (service account)` } });
    await tx.orgMembership.create({ data: { organizationId, userId: user.id, role: decision.value.role as ServiceAccountRole, invitedBy: actorEmail, acceptedAt: new Date() } });
    return tx.workspaceServiceAccount.create({ data: { id, organizationId, name: decision.value.name, userId: user.id, createdBy: actorEmail } });
  });
  return { ok: true as const, value: { id: created.id, name: created.name, role: decision.value.role, email: serviceAccountEmail(created.id) } };
}

/** Switch a service account off: its membership ends and every key it owns is revoked at once. */
export async function disableServiceAccount(organizationId: string, id: string): Promise<{ ok: true; revokedKeys: number; name: string } | { ok: false; error: "service_account_not_found" }> {
  const row = await prisma.workspaceServiceAccount.findFirst({ where: { id, organizationId, disabledAt: null } });
  if (!row) return { ok: false, error: "service_account_not_found" };
  const now = new Date();
  const revoked = await prisma.$transaction(async (tx) => {
    const keys = await tx.apiKey.updateMany({ where: { organizationId, createdBy: serviceAccountEmail(row.id), revokedAt: null }, data: { revokedAt: now, revokedReason: "The service account that owned this key was switched off." } });
    await tx.orgMembership.deleteMany({ where: { organizationId, userId: row.userId } });
    await tx.workspaceServiceAccount.update({ where: { id: row.id }, data: { disabledAt: now } });
    return keys.count;
  });
  return { ok: true, revokedKeys: revoked, name: row.name };
}
