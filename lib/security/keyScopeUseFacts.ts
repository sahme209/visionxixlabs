/**
 * Reads which permission each of a workspace's API keys' calls needed in the last 90 days, from the
 * UsageEvent row every authenticated call writes (lib/security/authenticateApiKey.ts). One grouped query
 * over the (organizationId, eventKind, createdAt) index. Null when it can't be read, so nothing is
 * called unused on a failed read.
 */
import { prisma } from "@/lib/db";
import { SCOPE_USE_WINDOW_DAYS, type ScopeCall } from "./keyScopeUse";

export async function readKeyScopeCalls(orgId: string, now = new Date()): Promise<Map<string, ScopeCall[]> | null> {
  try {
    const since = new Date(now.getTime() - SCOPE_USE_WINDOW_DAYS * 86_400_000);
    const rows = await prisma.$queryRaw<{ keyId: string | null; scope: string | null; lastAt: Date }[]>`
      SELECT "metadata"->>'apiKeyId' AS "keyId", "metadata"->>'requiredScope' AS "scope", MAX("createdAt") AS "lastAt"
      FROM "UsageEvent"
      WHERE "organizationId" = ${orgId} AND "eventKind" = 'api_v1_call' AND "createdAt" >= ${since}
      GROUP BY 1, 2`;
    const out = new Map<string, ScopeCall[]>();
    for (const r of rows) {
      if (!r.keyId || !r.scope) continue;
      const list = out.get(r.keyId) ?? [];
      list.push({ scope: r.scope, lastAt: new Date(r.lastAt).toISOString() });
      out.set(r.keyId, list);
    }
    return out;
  } catch {
    return null;
  }
}
