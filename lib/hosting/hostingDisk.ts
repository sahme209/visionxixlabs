/**
 * V19 Hosting persistent disk: one folder per app and environment whose files survive deploys, restarts and
 * rollbacks, like Render's persistent disks and Railway's volumes. Pure rules, safe in the browser; saved by
 * hostingRoutingStore.ts, sent to the server by hostingStore.ts, mounted by the agent (deploy/hosting/agent.mjs).
 *
 * - Each environment of the app gets its own Docker volume on its server (`v19-disk-<slot>`), mounted at the
 *   folder the app chose. Production and staging never share files.
 * - Releases, the pre-deploy command and jobs see the disk. Pull request and branch previews, folder uploads and
 *   release addresses never do: a preview must not read or change production files.
 * - A disk belongs to one copy at a time: with a disk an environment runs one copy and no gradual rollouts, and
 *   a deploy stops the current version before the new one starts (a few seconds without service, as on Render).
 *   If the new version fails its health check, the previous version starts again on the same disk.
 * - The files live on the server's own disk with no size cap of their own. Backups (round BC, see
 *   hostingDiskBackups.ts) are compressed copies taken daily at a chosen hour and on request, kept on the same
 *   server in a second volume (`v19-disk-<slot>-backups`), newest `keep` of them, and can be restored.
 * - Switching the disk off keeps the files (switching it on again finds them). Deleting them is a separate,
 *   typed confirmation; each server removes the volume once no copy uses it any more (after the environment's
 *   next deploy without the disk), for up to a week after the request.
 * The setting lives in the app's routing JSON (`routing.disk = { mountPath, backups }`, `routing.diskDelete = { requestedAt }`).
 */

export const MAX_MOUNT_PATH_LENGTH = 120;
/** How long V19 keeps asking the servers to remove a deleted disk's volume. */
export const DISK_DELETE_HOURS = 7 * 24;

export interface DiskBackups { enabled: boolean; hourUtc: number; keep: number }
export const DEFAULT_DISK_BACKUPS: DiskBackups = { enabled: true, hourUtc: 3, keep: 7 };
export const MAX_DISK_BACKUPS_KEPT = 30;
export interface Disk { mountPath: string; backups: DiskBackups }

/** What a server receives with a release, the pre-deploy command or a job. */
export interface AgentDisk { volume: string; mountPath: string }

export type DiskError = "disk_path_invalid" | "disk_path_reserved" | "disk_backup_hour_invalid" | "disk_backup_keep_invalid" | "disk_needs_one_copy" | "disk_no_gradual_rollouts" | "disk_canary_running" | "disk_still_on" | "disk_confirm_mismatch";

const SEGMENT = /^[A-Za-z0-9._-]+$/;
// Folders the image's own system lives in: mounting over them breaks the container.
const RESERVED = ["/bin", "/boot", "/dev", "/etc", "/lib", "/lib32", "/lib64", "/libx32", "/proc", "/run", "/sbin", "/sys", "/usr", "/var/run", "/var/lib/docker"];
const SLOT_RE = /^[a-z0-9][a-z0-9-]{0,47}$/;

/** A mount path, checked: absolute, plain folder names, no `.`/`..`, not the root or a system folder. */
export function checkMountPath(raw: unknown): { ok: true; value: string } | { ok: false; error: "disk_path_invalid" | "disk_path_reserved" } {
  if (typeof raw !== "string") return { ok: false, error: "disk_path_invalid" };
  if (/^\/+$/.test(raw.trim())) return { ok: false, error: "disk_path_reserved" };
  const path = raw.trim().replace(/\/+$/, "");
  if (!path.startsWith("/") || path.length > MAX_MOUNT_PATH_LENGTH) return { ok: false, error: "disk_path_invalid" };
  const segments = path.slice(1).split("/");
  if (!segments[0] || segments.some((s) => !SEGMENT.test(s) || s === "." || s === "..")) return { ok: false, error: "disk_path_invalid" };
  if (RESERVED.some((r) => path === r || path.startsWith(`${r}/`))) return { ok: false, error: "disk_path_reserved" };
  return { ok: true, value: path };
}

/** Saved backup settings; anything missing or out of range falls back to the default (daily at 03:00 UTC, keep 7). */
export function diskBackupsOf(raw: unknown): DiskBackups {
  const b = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const hour = Number.isInteger(b.hourUtc) && (b.hourUtc as number) >= 0 && (b.hourUtc as number) <= 23 ? (b.hourUtc as number) : DEFAULT_DISK_BACKUPS.hourUtc;
  const keep = Number.isInteger(b.keep) && (b.keep as number) >= 1 && (b.keep as number) <= MAX_DISK_BACKUPS_KEPT ? (b.keep as number) : DEFAULT_DISK_BACKUPS.keep;
  return { enabled: typeof b.enabled === "boolean" ? b.enabled : DEFAULT_DISK_BACKUPS.enabled, hourUtc: hour, keep };
}

/** What was saved, or null when the app has no disk. */
export function diskOf(routing: unknown): Disk | null {
  const r = routing && typeof routing === "object" && !Array.isArray(routing) ? (routing as Record<string, unknown>).disk : null;
  if (!r || typeof r !== "object" || Array.isArray(r)) return null;
  const checked = checkMountPath((r as Record<string, unknown>).mountPath);
  return checked.ok ? { mountPath: checked.value, backups: diskBackupsOf((r as Record<string, unknown>).backups) } : null;
}

/** When deleting the disk's files was asked for, or null. */
export function diskDeleteOf(routing: unknown): Date | null {
  const r = routing && typeof routing === "object" && !Array.isArray(routing) ? (routing as Record<string, unknown>).diskDelete : null;
  if (!r || typeof r !== "object" || Array.isArray(r)) return null;
  const at = new Date(String((r as Record<string, unknown>).requestedAt ?? ""));
  return Number.isNaN(at.getTime()) ? null : at;
}

export interface DiskBlockers { maxInstances: number; gradualRollouts: boolean; canaryRunning: boolean }

/**
 * A form's input. An empty path switches the disk off (the files stay). Turning it on is refused while an
 * environment runs more than one copy, rolls out gradually or has a gradual rollout under way. Backup settings
 * left out keep `current` (or the default).
 */
export function validateDisk(raw: unknown, blockers: DiskBlockers, current: DiskBackups = DEFAULT_DISK_BACKUPS): { ok: true; value: Disk | null } | { ok: false; error: DiskError } {
  const o = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : null;
  if (!o) return { ok: false, error: "disk_path_invalid" };
  const path = o.mountPath === undefined || o.mountPath === null ? "" : o.mountPath;
  if (typeof path !== "string") return { ok: false, error: "disk_path_invalid" };
  if (!path.trim()) return { ok: true, value: null };
  const checked = checkMountPath(path);
  if (!checked.ok) return checked;
  if (blockers.maxInstances > 1) return { ok: false, error: "disk_needs_one_copy" };
  if (blockers.gradualRollouts) return { ok: false, error: "disk_no_gradual_rollouts" };
  if (blockers.canaryRunning) return { ok: false, error: "disk_canary_running" };
  const hour = o.backupHourUtc === undefined ? current.hourUtc : o.backupHourUtc;
  if (!Number.isInteger(hour) || (hour as number) < 0 || (hour as number) > 23) return { ok: false, error: "disk_backup_hour_invalid" };
  const keep = o.backupKeep === undefined ? current.keep : o.backupKeep;
  if (!Number.isInteger(keep) || (keep as number) < 1 || (keep as number) > MAX_DISK_BACKUPS_KEPT) return { ok: false, error: "disk_backup_keep_invalid" };
  const enabled = typeof o.backupsEnabled === "boolean" ? o.backupsEnabled : current.enabled;
  return { ok: true, value: { mountPath: checked.value, backups: { enabled, hourUtc: hour as number, keep: keep as number } } };
}

/** The routing JSON's disk entries. Turning a disk on withdraws an earlier request to delete its files. */
export function diskJson(d: Disk | null, deleteRequestedAt: Date | null): Record<string, unknown> {
  return { ...(d ? { disk: { mountPath: d.mountPath, backups: { ...d.backups } } } : {}), ...(!d && deleteRequestedAt ? { diskDelete: { requestedAt: deleteRequestedAt.toISOString() } } : {}) };
}

/** Deleting the files needs the disk switched off and the app's name typed. */
export function checkDiskDelete(routing: unknown, appName: string, typed: unknown): { ok: true } | { ok: false; error: DiskError } {
  if (diskOf(routing)) return { ok: false, error: "disk_still_on" };
  if (typeof typed !== "string" || typed.trim() !== appName) return { ok: false, error: "disk_confirm_mismatch" };
  return { ok: true };
}

export function diskVolume(slot: string): string | null {
  return SLOT_RE.test(slot) ? `v19-disk-${slot}` : null;
}

/** Only releases get the disk: previews, folder uploads and release addresses never do. */
export function diskFor(d: Disk | null, slot: string, kind: string): AgentDisk | null {
  const volume = diskVolume(slot);
  return d && volume && kind === "release" ? { volume, mountPath: d.mountPath } : null;
}

/** Volumes a server should remove: an app whose disk is off and whose files were asked to be deleted lately (the disk and its backups). */
export function disksToRemove(apps: Array<{ routing: unknown; slots: string[] }>, now: Date): string[] {
  const out: string[] = [];
  for (const a of apps) {
    const at = diskDeleteOf(a.routing);
    if (diskOf(a.routing) || !at || now.getTime() - at.getTime() > DISK_DELETE_HOURS * 3_600_000 || at.getTime() > now.getTime() + 60_000) continue;
    for (const s of a.slots) { const v = diskVolume(s); if (v) out.push(v, `${v}-backups`); }
  }
  return [...new Set(out)];
}

/** Copies an environment may run: one with a disk, else what was set (1–10). */
export function instancesWithDisk(instances: number, d: Disk | null): number {
  return d ? 1 : Math.min(Math.max(instances, 1), 10);
}

export function describeDiskBackups(b: DiskBackups): string {
  return b.enabled ? `backed up daily at ${String(b.hourUtc).padStart(2, "0")}:00 UTC, newest ${b.keep} kept` : "no daily backup (only on request)";
}

export function describeDisk(d: Disk | null): string {
  return d ? `keeps files in ${d.mountPath} across deploys (one copy per environment; a deploy stops the current version first; ${describeDiskBackups(d.backups)})` : "keeps no files across deploys";
}
