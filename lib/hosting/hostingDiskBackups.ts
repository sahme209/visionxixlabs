/**
 * V19 Hosting persistent disk backups: pure rules shared by the store (hostingDiskBackupStore.ts), the report route
 * and the cockpit. The server's agent (deploy/hosting/agent.mjs) does the work:
 *
 * - A backup is a gzip-compressed tar of the environment's disk volume (`v19-disk-<slot>`), written to a second
 *   volume on the same server (`v19-disk-<slot>-backups`) as `<slot>-<YYYYMMDD-HHMMSS>.tar.gz`. The newest `keep`
 *   stay. It is taken while the app runs: files written during the copy may be caught half-way, so an app that
 *   keeps a database file on the disk (SQLite) should also take that database's own backup, e.g. from a job.
 * - The daily backup runs once its UTC hour has passed; "Back up now" runs at the server's next check. Each one is
 *   a token (`d<YYYYMMDD>` / `m<ms>`) the agent remembers, so a restart never repeats one (same scheme as databases).
 * - A restore stops the live version, first copies the current files to a `-before-restore` backup, then replaces
 *   the disk's files with the backup's and starts the live version again. Jobs that are running are not stopped.
 * - Backups live on the same server: they help with a bad deploy or a deleted file, not with losing the server.
 */
import { backupToken } from "@/lib/hosting/hostingDatabases";
import type { DiskBackups } from "@/lib/hosting/hostingDisk";

export const DISK_BACKUP_FILE_RE = /^[a-z0-9][a-z0-9-]{0,80}\.tar\.gz$/;
const SLOT_RE = /^[a-z0-9][a-z0-9-]{0,47}$/;
const TOKEN_RE = /^[mdr]\d{1,14}$/;

export interface DiskBackupFile { file: string; sizeBytes: number; at: string }

/** What a server receives per environment with a disk: the backup it owes now (or null) and the restore waiting. */
export interface AgentDiskBackup { slot: string; backup: { token: string | null; keep: number }; restore: { token: string; file: string } | null }

export interface DiskStateRow { lastBackupAt: Date | null; backupRequestedAt: Date | null; createdAt: Date; restoreRequest: unknown }

/** The backup this environment owes now, as a token, or null. */
export function diskBackupToken(row: DiskStateRow, settings: DiskBackups, now: Date): string | null {
  return backupToken({ backupsEnabled: settings.enabled, backupHourUtc: settings.hourUtc, lastBackupAt: row.lastBackupAt, backupRequestedAt: row.backupRequestedAt, createdAt: row.createdAt }, now);
}

/** The restore waiting for the server, as a token, or null. */
export function diskRestoreOf(raw: unknown): { token: string; file: string } | null {
  const r = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : null;
  if (!r || typeof r.file !== "string" || !DISK_BACKUP_FILE_RE.test(r.file) || typeof r.requestedAt !== "string") return null;
  const at = new Date(r.requestedAt).getTime();
  return Number.isFinite(at) ? { token: `r${at}`, file: r.file } : null;
}

export function diskBackupsOf(raw: unknown): DiskBackupFile[] {
  return (Array.isArray(raw) ? raw : []).flatMap((b) => {
    const x = (b && typeof b === "object" ? b : {}) as Record<string, unknown>;
    const at = typeof x.at === "string" ? new Date(x.at) : null;
    return typeof x.file === "string" && DISK_BACKUP_FILE_RE.test(x.file) && typeof x.sizeBytes === "number" && Number.isFinite(x.sizeBytes) && x.sizeBytes >= 0 && at && Number.isFinite(at.getTime())
      ? [{ file: x.file, sizeBytes: Math.round(x.sizeBytes), at: at.toISOString() }] : [];
  }).sort((a, b) => b.at.localeCompare(a.at)).slice(0, 60);
}

export function agentDiskBackup(slot: string, row: DiskStateRow, settings: DiskBackups, now: Date): AgentDiskBackup | null {
  if (!SLOT_RE.test(slot)) return null;
  return { slot, backup: { token: diskBackupToken(row, settings, now), keep: settings.keep }, restore: diskRestoreOf(row.restoreRequest) };
}

export interface DiskReport {
  slot: string;
  backups: DiskBackupFile[] | null;
  backup: { token: string; ok: boolean; file: string | null; error: string | null } | null;
  restore: { token: string; ok: boolean; error: string | null } | null;
}

const text = (v: unknown, max: number) => (typeof v === "string" ? v.replace(/[^\x20-\x7E]/g, " ").slice(0, max) : null);

export function parseDiskReports(raw: unknown): DiskReport[] {
  if (!Array.isArray(raw)) return [];
  return raw.slice(0, 80).flatMap((item) => {
    const x = (item && typeof item === "object" ? item : {}) as Record<string, unknown>;
    if (typeof x.slot !== "string" || !SLOT_RE.test(x.slot)) return [];
    const b = x.backup && typeof x.backup === "object" ? (x.backup as Record<string, unknown>) : null;
    const r = x.restore && typeof x.restore === "object" ? (x.restore as Record<string, unknown>) : null;
    const backup = b && typeof b.token === "string" && TOKEN_RE.test(b.token) && typeof b.ok === "boolean" ? { token: b.token, ok: b.ok, file: typeof b.file === "string" && DISK_BACKUP_FILE_RE.test(b.file) ? b.file : null, error: text(b.error, 300) } : null;
    const restore = r && typeof r.token === "string" && TOKEN_RE.test(r.token) && typeof r.ok === "boolean" ? { token: r.token, ok: r.ok, error: text(r.error, 300) } : null;
    const backups = Array.isArray(x.backups) ? diskBackupsOf(x.backups) : null;
    return backup || restore || backups ? [{ slot: x.slot, backups, backup, restore }] : [];
  });
}

/** The state changes a report makes, given what is stored. Pure, so the rules are tested without a database. */
export function applyDiskReport(row: { restoreRequest: unknown }, rep: DiskReport, now: Date): { data: Record<string, unknown>; restoreSettled: { ok: boolean; file: string; error: string | null } | null } {
  const data: Record<string, unknown> = {};
  if (rep.backups) data.backups = rep.backups;
  if (rep.backup) {
    if (rep.backup.ok) { data.lastBackupAt = now; data.lastBackupError = null; }
    else data.lastBackupError = rep.backup.error ?? "the backup failed";
    // A failed requested backup is not retried on its own; the request is settled either way.
    if (!rep.backup.ok && rep.backup.token.startsWith("m")) data.backupRequestedAt = null;
  }
  const pending = diskRestoreOf(row.restoreRequest);
  let restoreSettled: { ok: boolean; file: string; error: string | null } | null = null;
  if (rep.restore && pending && rep.restore.token === pending.token) {
    data.restoreRequest = {}; // an empty object means no restore is waiting
    if (rep.restore.ok) { data.lastRestoreAt = now; data.lastRestoreError = null; } else data.lastRestoreError = rep.restore.error ?? "the restore failed";
    restoreSettled = { ok: rep.restore.ok, file: pending.file, error: rep.restore.error };
  }
  return { data, restoreSettled };
}
