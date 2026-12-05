/**
 * V19 Hosting one-click databases (pure): Postgres or Redis next to the apps on a hosting server, reachable only on
 * the server's private network, with scheduled and on-demand backups kept on the server. No I/O here.
 */

export type DatabaseKind = "postgres" | "redis";
export const DATABASE_KINDS: readonly DatabaseKind[] = ["postgres", "redis"];
export const MAX_DATABASES_PER_WORKSPACE = 20;
export const DEFAULT_ENV_VAR: Record<DatabaseKind, string> = { postgres: "DATABASE_URL", redis: "REDIS_URL" };
/** What the agent runs; it pins these itself and never takes an image name from V19. */
export const DATABASE_IMAGE: Record<DatabaseKind, string> = { postgres: "postgres:17-alpine", redis: "redis:7-alpine" };
export const KIND_LABEL: Record<DatabaseKind, string> = { postgres: "Postgres 17", redis: "Redis 7" };

const NAME_RE = /^[A-Za-z0-9][A-Za-z0-9 ._-]{0,47}$/;
const ENV_VAR_RE = /^[A-Z_][A-Z0-9_]{0,63}$/;
const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
export const BACKUP_FILE_RE = /^[a-z0-9][a-z0-9-]{0,80}\.(dump|rdb)$/;
export const DB_SLUG_RE = /^[a-z0-9][a-z0-9-]{0,39}$/;
const RESERVED_ENV = new Set(["PORT", "PATH", "HOME", "HOSTNAME", "V19_PREVIEW", "V19_PULL_REQUEST", "V19_DEPLOY_SOURCE"]);

export interface DatabaseInput { name: string; kind: DatabaseKind; serverId: string; environmentId: string | null; appIds: string[]; envVar: string; backupsEnabled: boolean; backupHourUtc: number; backupKeep: number }
export type DatabaseInputError = "name_invalid" | "kind_invalid" | "server_invalid" | "environment_invalid" | "apps_invalid" | "env_var_invalid" | "backup_hour_invalid" | "backup_keep_invalid";

export function validateDatabaseInput(raw: Record<string, unknown>): { ok: true; value: DatabaseInput } | { ok: false; error: DatabaseInputError } {
  const name = typeof raw.name === "string" ? raw.name.trim() : "";
  if (!NAME_RE.test(name)) return { ok: false, error: "name_invalid" };
  if (!DATABASE_KINDS.includes(raw.kind as DatabaseKind)) return { ok: false, error: "kind_invalid" };
  const kind = raw.kind as DatabaseKind;
  if (typeof raw.serverId !== "string" || !ID_RE.test(raw.serverId)) return { ok: false, error: "server_invalid" };
  const environmentId = raw.environmentId === null || raw.environmentId === undefined || raw.environmentId === "" ? null : raw.environmentId;
  if (environmentId !== null && (typeof environmentId !== "string" || !ID_RE.test(environmentId))) return { ok: false, error: "environment_invalid" };
  const appIds = raw.appIds === undefined ? [] : raw.appIds;
  if (!Array.isArray(appIds) || appIds.length > 20 || !appIds.every((a) => typeof a === "string" && ID_RE.test(a))) return { ok: false, error: "apps_invalid" };
  const envVar = raw.envVar === undefined || raw.envVar === "" ? DEFAULT_ENV_VAR[kind] : raw.envVar;
  if (typeof envVar !== "string" || !ENV_VAR_RE.test(envVar) || RESERVED_ENV.has(envVar)) return { ok: false, error: "env_var_invalid" };
  const hour = raw.backupHourUtc === undefined ? 3 : raw.backupHourUtc;
  if (typeof hour !== "number" || !Number.isInteger(hour) || hour < 0 || hour > 23) return { ok: false, error: "backup_hour_invalid" };
  const keep = raw.backupKeep === undefined ? 7 : raw.backupKeep;
  if (typeof keep !== "number" || !Number.isInteger(keep) || keep < 1 || keep > 30) return { ok: false, error: "backup_keep_invalid" };
  return { ok: true, value: { name, kind, serverId: raw.serverId, environmentId: environmentId as string | null, appIds: [...new Set(appIds as string[])], envVar, backupsEnabled: raw.backupsEnabled !== false, backupHourUtc: hour, backupKeep: keep } };
}

/** Container-safe slug: "orders-db-x7k2p". The suffix keeps it unique even when names repeat. */
export function databaseSlug(name: string, suffix: string): string {
  const base = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 32) || "db";
  return `${base}-${suffix.toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 6)}`.slice(0, 40);
}

export const databaseHost = (slug: string) => `v19-db-${slug}`;

/** What linked apps receive. Only reachable from containers on the same server's private network. */
export function connectionUrl(kind: DatabaseKind, slug: string, password: string): string {
  const pw = encodeURIComponent(password);
  return kind === "postgres" ? `postgres://app:${pw}@${databaseHost(slug)}:5432/app` : `redis://:${pw}@${databaseHost(slug)}:6379`;
}

/** The same URL with the password hidden, for screens. */
export function maskedUrl(kind: DatabaseKind, slug: string): string {
  return kind === "postgres" ? `postgres://app:••••••@${databaseHost(slug)}:5432/app` : `redis://:••••••@${databaseHost(slug)}:6379`;
}

/**
 * Which backup the server should take now, as a token it remembers so each runs once:
 * "m<ms>" for a requested one newer than the last backup, "d<YYYYMMDD>" for today's scheduled one once its hour passed.
 */
export function backupToken(db: { backupsEnabled: boolean; backupHourUtc: number; lastBackupAt: Date | null; backupRequestedAt: Date | null; createdAt: Date }, now: Date): string | null {
  if (db.backupRequestedAt && (!db.lastBackupAt || db.backupRequestedAt > db.lastBackupAt)) return `m${db.backupRequestedAt.getTime()}`;
  if (!db.backupsEnabled) return null;
  const scheduled = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), db.backupHourUtc));
  if (now < scheduled || db.createdAt > scheduled) return null;
  if (db.lastBackupAt && db.lastBackupAt >= scheduled) return null;
  return `d${scheduled.toISOString().slice(0, 10).replace(/-/g, "")}`;
}

/** The restore waiting for the server, as a token, or null. */
export function restoreOf(raw: unknown): { token: string; file: string } | null {
  const r = raw && typeof raw === "object" ? raw as Record<string, unknown> : null;
  if (!r || typeof r.file !== "string" || !BACKUP_FILE_RE.test(r.file) || typeof r.requestedAt !== "string") return null;
  const at = new Date(r.requestedAt).getTime();
  return Number.isFinite(at) ? { token: `r${at}`, file: r.file } : null;
}

export interface BackupFile { file: string; sizeBytes: number; at: string }
export function backupsOf(raw: unknown): BackupFile[] {
  return (Array.isArray(raw) ? raw : []).flatMap((b) => {
    const x = (b && typeof b === "object" ? b : {}) as Record<string, unknown>;
    const at = typeof x.at === "string" ? new Date(x.at) : null;
    return typeof x.file === "string" && BACKUP_FILE_RE.test(x.file) && typeof x.sizeBytes === "number" && x.sizeBytes >= 0 && at && Number.isFinite(at.getTime())
      ? [{ file: x.file, sizeBytes: Math.round(x.sizeBytes), at: at.toISOString() }] : [];
  }).sort((a, b) => b.at.localeCompare(a.at)).slice(0, 60);
}

export interface DatabaseReport {
  id: string;
  status: "starting" | "running" | "failed" | "removed" | null;
  reason: string | null;
  backups: BackupFile[] | null;
  backup: { token: string; ok: boolean; file: string | null; error: string | null } | null;
  restore: { token: string; ok: boolean; error: string | null } | null;
}

const text = (v: unknown, max: number) => (typeof v === "string" ? v.replace(/[^\x20-\x7E]/g, " ").slice(0, max) : null);
const TOKEN_RE = /^[mdr]\d{1,14}$/;

export function parseDatabaseReports(raw: unknown): DatabaseReport[] {
  if (!Array.isArray(raw)) return [];
  return raw.slice(0, MAX_DATABASES_PER_WORKSPACE * 2).flatMap((item) => {
    const x = (item && typeof item === "object" ? item : {}) as Record<string, unknown>;
    if (typeof x.id !== "string" || !ID_RE.test(x.id)) return [];
    const status = ["starting", "running", "failed", "removed"].includes(x.status as string) ? x.status as DatabaseReport["status"] : null;
    const b = x.backup && typeof x.backup === "object" ? x.backup as Record<string, unknown> : null;
    const r = x.restore && typeof x.restore === "object" ? x.restore as Record<string, unknown> : null;
    return [{
      id: x.id, status, reason: text(x.reason, 300),
      backups: Array.isArray(x.backups) ? backupsOf(x.backups) : null,
      backup: b && typeof b.token === "string" && TOKEN_RE.test(b.token) && typeof b.ok === "boolean" ? { token: b.token, ok: b.ok, file: typeof b.file === "string" && BACKUP_FILE_RE.test(b.file) ? b.file : null, error: text(b.error, 300) } : null,
      restore: r && typeof r.token === "string" && TOKEN_RE.test(r.token) && typeof r.ok === "boolean" ? { token: r.token, ok: r.ok, error: text(r.error, 300) } : null,
    }];
  });
}

/** Whether a database's URL goes to a release of this app in this environment on this server. */
export function databaseServes(db: { serverId: string; environmentId: string | null; appIds: string[]; status: string }, rollout: { serverId: string; appId: string | null; environmentId: string | null; kind: string }): boolean {
  if (rollout.kind !== "release" || !rollout.appId) return false;
  if (db.status === "removing" || db.status === "removed") return false;
  return db.serverId === rollout.serverId && db.appIds.includes(rollout.appId) && (db.environmentId === null || db.environmentId === rollout.environmentId);
}

export function bytesLabel(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1048576) return `${(n / 1024).toFixed(1)} KB`;
  if (n < 1073741824) return `${(n / 1048576).toFixed(1)} MB`;
  return `${(n / 1073741824).toFixed(2)} GB`;
}
