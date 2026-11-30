/**
 * Audit log API paging (pure). Events are returned oldest first in a stable order (occurredAt, id), and
 * the cursor names the last event delivered, so a SIEM poller that stores nextCursor never misses or
 * repeats an event, even when many share a timestamp.
 */
export interface AuditCursor { at: Date; id: string }

export function encodeCursor(c: AuditCursor): string {
  return Buffer.from(`${c.at.toISOString()}|${c.id}`, "utf8").toString("base64url");
}

export function decodeCursor(raw: string | null): AuditCursor | null | "invalid" {
  if (raw === null || raw === "") return null;
  if (raw.length > 200 || !/^[A-Za-z0-9_-]+$/.test(raw)) return "invalid";
  const text = Buffer.from(raw, "base64url").toString("utf8");
  const m = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z)\|([A-Za-z0-9_.:-]{1,100})$/.exec(text);
  if (!m) return "invalid";
  const at = new Date(m[1]);
  return Number.isNaN(at.getTime()) ? "invalid" : { at, id: m[2] };
}

/** Prisma where-clause for "strictly after the cursor" in (occurredAt, id) order. */
export function afterCursorWhere(c: AuditCursor | null, since: Date | null): Record<string, unknown> {
  if (c) return { OR: [{ occurredAt: { gt: c.at } }, { occurredAt: c.at, id: { gt: c.id } }] };
  return since ? { occurredAt: { gte: since } } : {};
}

/** The same clause for a table whose time column is named differently (AuditEvent.createdAt). */
export function afterCursorWhereOn(field: string, c: AuditCursor | null, since: Date | null): Record<string, unknown> {
  if (c) return { OR: [{ [field]: { gt: c.at } }, { [field]: c.at, id: { gt: c.id } }] };
  return since ? { [field]: { gte: since } } : {};
}

/** Merge two lists already sorted by (time, id) and keep the first `limit` in that order. */
export function mergeByCursorOrder<T extends { occurredAt: Date; id: string }>(a: readonly T[], b: readonly T[], limit: number): T[] {
  return [...a, ...b].sort((x, y) => x.occurredAt.getTime() - y.occurredAt.getTime() || (x.id < y.id ? -1 : x.id > y.id ? 1 : 0)).slice(0, limit);
}

export const AUDIT_API_MAX_LIMIT = 1000;
export function parseLimit(raw: string | null): number | null {
  if (raw === null) return 500;
  const n = Number(raw);
  return Number.isInteger(n) && n >= 1 && n <= AUDIT_API_MAX_LIMIT ? n : null;
}
