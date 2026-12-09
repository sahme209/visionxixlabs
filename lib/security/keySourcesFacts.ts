/**
 * Reads where each of a workspace's API keys was called from in the last 30 days, from the
 * UsageEvent row every authenticated call writes (`metadata.ip`). One grouped query over the
 * (organizationId, eventKind, createdAt) index. Null when it can't be read, so no allow list is
 * suggested and no lock-out check passes on a failed read.
 */
import { prisma } from "@/lib/db";
import { SOURCE_WINDOW_DAYS, type SourceCall } from "./keySources";

export async function readKeySourceCalls(orgId: string, now = new Date(), apiKeyId?: string): Promise<Map<string, SourceCall[]> | null> {
  try {
    const since = new Date(now.getTime() - SOURCE_WINDOW_DAYS * 86_400_000);
    const rows = apiKeyId
      ? await prisma.$queryRaw<{ keyId: string | null; ip: string | null; n: bigint | number; firstAt: Date; lastAt: Date }[]>`
          SELECT "metadata"->>'apiKeyId' AS "keyId", "metadata"->>'ip' AS "ip", COUNT(*) AS "n", MIN("createdAt") AS "firstAt", MAX("createdAt") AS "lastAt"
          FROM "UsageEvent"
          WHERE "organizationId" = ${orgId} AND "eventKind" = 'api_v1_call' AND "createdAt" >= ${since} AND "metadata"->>'apiKeyId' = ${apiKeyId}
          GROUP BY 1, 2`
      : await prisma.$queryRaw<{ keyId: string | null; ip: string | null; n: bigint | number; firstAt: Date; lastAt: Date }[]>`
          SELECT "metadata"->>'apiKeyId' AS "keyId", "metadata"->>'ip' AS "ip", COUNT(*) AS "n", MIN("createdAt") AS "firstAt", MAX("createdAt") AS "lastAt"
          FROM "UsageEvent"
          WHERE "organizationId" = ${orgId} AND "eventKind" = 'api_v1_call' AND "createdAt" >= ${since}
          GROUP BY 1, 2`;
    const out = new Map<string, SourceCall[]>();
    for (const r of rows) {
      if (!r.keyId || !r.ip) continue;
      const list = out.get(r.keyId) ?? [];
      list.push({ ip: r.ip, count: Number(r.n), firstAt: new Date(r.firstAt).toISOString(), lastAt: new Date(r.lastAt).toISOString() });
      out.set(r.keyId, list);
    }
    return out;
  } catch {
    return null;
  }
}
