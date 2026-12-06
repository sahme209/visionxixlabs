/**
 * Tell owners and admins, once per key, that an API key expires within 14 days and hasn't been rotated.
 * Runs inside the hourly /api/cron/evidence-schedules job. Each key is claimed (expiryNoticeAt set)
 * before anyone is told, so overlapping runs never notify twice; email and webhooks are best-effort.
 */
import { EXPIRY_NOTICE_DAYS, type ExpiringKeyLine } from "./apiKeyRotation";

const DAY = 86_400_000;

interface Row { id: string; organizationId: string; name: string; prefix: string; expiresAt: Date | null; lastUsedAt: Date | null }

export interface ExpiryNoticeDb {
  apiKey: {
    findMany(args: unknown): Promise<Row[]>;
    updateMany(args: unknown): Promise<{ count: number }>;
  };
}

export interface ExpiryNoticeDeps {
  /** Email the workspace's verified owners and admins. */
  notify: ((organizationId: string, keys: ExpiringKeyLine[], now: Date) => Promise<void>) | null;
  /** Send one api_key.expiring webhook. */
  dispatch: ((input: { organizationId: string; eventKind: "api_key.expiring"; data: Record<string, unknown> }) => Promise<unknown>) | null;
  clock?: () => Date;
}

export interface ExpiryNoticeRunResult { due: number; claimed: number; workspacesNotified: number }

export function createApiKeyExpiryNotices(db: ExpiryNoticeDb, deps: ExpiryNoticeDeps) {
  return {
    async runDue(): Promise<ExpiryNoticeRunResult> {
      const now = (deps.clock ?? (() => new Date()))();
      const rows = await db.apiKey.findMany({
        where: { revokedAt: null, rotatedAt: null, expiryNoticeAt: null, expiresAt: { gt: now, lte: new Date(now.getTime() + EXPIRY_NOTICE_DAYS * DAY) } },
        select: { id: true, organizationId: true, name: true, prefix: true, expiresAt: true, lastUsedAt: true },
        orderBy: { expiresAt: "asc" },
        take: 500,
      });
      const byOrg = new Map<string, Array<Row & { expiresAt: Date }>>();
      let claimed = 0;
      for (const r of rows) {
        if (!r.expiresAt) continue;
        const won = await db.apiKey.updateMany({ where: { id: r.id, expiryNoticeAt: null, rotatedAt: null, revokedAt: null }, data: { expiryNoticeAt: now } });
        if (won.count !== 1) continue;
        claimed += 1;
        const list = byOrg.get(r.organizationId) ?? [];
        list.push({ ...r, expiresAt: r.expiresAt });
        byOrg.set(r.organizationId, list);
      }
      for (const [organizationId, keys] of byOrg) {
        if (deps.notify) {
          try { await deps.notify(organizationId, keys.map((k) => ({ name: k.name, prefix: k.prefix, expiresAt: k.expiresAt, lastUsedAt: k.lastUsedAt })), now); } catch { /* best-effort */ }
        }
        if (deps.dispatch) {
          for (const k of keys) {
            try {
              await deps.dispatch({ organizationId, eventKind: "api_key.expiring", data: { apiKeyId: k.id, name: k.name, prefix: k.prefix, expiresAt: k.expiresAt.toISOString(), lastUsedAt: k.lastUsedAt?.toISOString() ?? null } });
            } catch { /* best-effort */ }
          }
        }
      }
      return { due: rows.length, claimed, workspacesNotified: byOrg.size };
    },
  };
}
