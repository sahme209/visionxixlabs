/**
 * Small founder documents (the owner to-do list, lead follow-ups) stored beside the operations map
 * in the founder document table. Every save checks the version the founder read and keeps a
 * dated revision, so two tabs can never silently overwrite each other.
 */
import "server-only";
import { prisma } from "@/lib/db";

export async function readFounderDoc(id: string): Promise<{ document: unknown; version: number }> {
  const row = await prisma.founderBlueprint.findUnique({ where: { id }, select: { document: true, version: true } });
  return { document: row?.document ?? null, version: row?.version ?? 0 };
}

/**
 * Saves `next(current)` if the stored version still equals `expectedVersion`. Returns null when the
 * document changed since it was read, or when `next` refuses the change by returning null.
 */
export async function saveFounderDoc<T extends object>(id: string, expectedVersion: number, by: string, summary: string, next: (current: unknown) => T | null): Promise<{ version: number; document: T } | null> {
  return prisma.$transaction(async (tx) => {
    const current = await tx.founderBlueprint.findUnique({ where: { id }, select: { version: true, document: true } });
    if ((current?.version ?? 0) !== expectedVersion) return null;
    const document = next(current?.document ?? null);
    if (!document) return null;
    const version = expectedVersion + 1;
    if (current) {
      const r = await tx.founderBlueprint.updateMany({ where: { id, version: expectedVersion }, data: { document: document as object, version, updatedByEmail: by } });
      if (r.count !== 1) return null;
    } else {
      await tx.founderBlueprint.create({ data: { id, document: document as object, version, updatedByEmail: by } });
    }
    await tx.founderBlueprintRevision.create({ data: { blueprintId: id, version, document: document as object, summary, savedByEmail: by } });
    return { version, document };
  });
}
