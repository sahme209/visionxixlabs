import "server-only";

import { prisma } from "@/lib/db";

/**
 * Archived tenants are retired customers: their environments keep their history but take no new
 * deployments, rollbacks or runbook runs. Returns the archived tenant's slug, null when the
 * environment belongs to no archived tenant. Read errors refuse (fail closed) by throwing.
 */
export async function archivedTenantOf(organizationId: string, tags: readonly string[] | null | undefined): Promise<string | null> {
  const slugs = (tags ?? []).filter((t) => t.startsWith("tenant:")).map((t) => t.slice(7));
  if (!slugs.length) return null;
  const archived = await prisma.tenant.findFirst({ where: { organizationId, slug: { in: slugs }, archivedAt: { not: null } }, select: { slug: true } });
  return archived?.slug ?? null;
}

/** Slugs of every archived tenant in the workspace, for filtering plans such as fan-out. */
export async function archivedTenantSlugs(organizationId: string): Promise<Set<string>> {
  const rows = await prisma.tenant.findMany({ where: { organizationId, archivedAt: { not: null } }, select: { slug: true }, take: 1000 });
  return new Set(rows.map((r) => r.slug));
}
