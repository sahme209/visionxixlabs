/**
 * Reads the security check records for the founder console. Read-only. Returns null when the
 * records cannot be read, so the page says so instead of showing an estimate.
 */
import "server-only";
import { prisma } from "@/lib/db";
import { CONTROL_REGISTRY } from "@/lib/compliance/controlRegistry";
import { securityPosture, type SecurityPosture } from "./securityPosture";

const DAY = 86_400_000, HOUR = 3_600_000;

export async function readFounderSecurity(now = new Date()): Promise<SecurityPosture | null> {
  try {
    const since7 = new Date(now.getTime() - 7 * DAY);
    const unsealedCutoff = new Date(now.getTime() - 3 * HOUR);
    const [runs, latestSeal, seals7, unsigned7, sealedUpTo, eventsUpTo] = await Promise.all([
      prisma.complianceControlCheckRun.findMany({ where: { checkedAt: { gte: since7 } }, orderBy: { checkedAt: "desc" }, take: 500, select: { controlId: true, status: true, detail: true, checkedAt: true } }),
      prisma.auditSeal.findFirst({ orderBy: { createdAt: "desc" }, select: { createdAt: true, signature: true } }),
      prisma.auditSeal.count({ where: { createdAt: { gte: since7 } } }),
      prisma.auditSeal.count({ where: { createdAt: { gte: since7 }, signature: null } }),
      prisma.auditSeal.groupBy({ by: ["organizationId"], _max: { toCreatedAt: true } }),
      prisma.auditEvent.groupBy({ by: ["organizationId"], where: { createdAt: { gte: since7, lt: unsealedCutoff } }, _max: { createdAt: true } }),
    ]);
    const sealed = new Map(sealedUpTo.map((s) => [s.organizationId, s._max.toCreatedAt?.getTime() ?? 0]));
    const workspacesBehind = eventsUpTo.filter((e) => (e._max.createdAt?.getTime() ?? 0) > (sealed.get(e.organizationId) ?? 0)).length;
    const titles = Object.fromEntries(CONTROL_REGISTRY.map((c) => [c.id, c.title]));
    return securityPosture({
      controls: runs.map((r) => ({ controlId: r.controlId, status: r.status, detail: r.detail, checkedAt: r.checkedAt.toISOString() })),
      titles,
      seals: { lastSealAt: latestSeal?.createdAt.toISOString() ?? null, lastSealSigned: latestSeal ? Boolean(latestSeal.signature) : null, seals7, unsigned7, workspacesBehind },
      keys: { fieldEncryption: Boolean(process.env.FIELD_ENCRYPTION_KEY), auditSigning: Boolean(process.env.AUDIT_SIGNING_KEY) },
    }, now);
  } catch {
    return null;
  }
}
