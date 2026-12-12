/**
 * V19 Hosting server disk space (pure, safe in the browser): what uses a server's disk, and when to warn.
 *
 * - The server agent (0.26.0+) reads Docker's own disk usage every 10 minutes and sends it with the server's facts:
 *   the size of each V19 volume (app disks `v19-disk-<slot>`, their backups `…-backups`, databases `v19-db-<slug>`
 *   and their backups), all images and how much of that no container uses, and the build cache. Volumes that aren't
 *   V19's are never named. Docker can take a while to count, so the numbers are "as of" the time they were read.
 * - "Disk space is running low" fires per app environment on that server when the disk is 90% full or has under
 *   2 GB free, and resolves once it is under 85% with at least 3 GB free (the gap keeps it from flapping). Rule
 *   `diskLow`, on by default. It never deletes anything: the summary names what is using the space, and the fix
 *   (delete old backups, clear build cache, a bigger disk) stays a person's choice.
 */

export const DISK_LOW_PERCENT = 90;
export const DISK_LOW_FREE_MB = 2048;
export const DISK_OK_PERCENT = 85;
export const DISK_OK_FREE_MB = 3072;
const MAX_VOLUMES = 200;

/** V19's own volume names; anything else on the server is left out. */
export const V19_VOLUME_RE = /^v19-(disk|db)-[a-z0-9][a-z0-9-]{0,80}$/;

export interface StorageVolume { name: string; sizeMb: number }
export interface ServerStorage { at: string; volumes: StorageVolume[]; imagesMb: number; imagesUnusedMb: number; buildCacheMb: number }

export type VolumeKind = "app_disk" | "app_disk_backups" | "database" | "database_backups";
export interface VolumeOwner { kind: VolumeKind; key: string }

const num = (v: unknown, max = 1e9): number | null => (typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= max ? Math.round(v) : null);

/** The storage block from the server's facts, or null when there is none or it is malformed. */
export function parseStorage(raw: unknown): ServerStorage | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  const at = typeof r.at === "string" && !Number.isNaN(Date.parse(r.at)) ? new Date(r.at).toISOString() : null;
  const imagesMb = num(r.imagesMb), imagesUnusedMb = num(r.imagesUnusedMb), buildCacheMb = num(r.buildCacheMb);
  if (!at || imagesMb === null || imagesUnusedMb === null || buildCacheMb === null || !Array.isArray(r.volumes)) return null;
  const volumes: StorageVolume[] = [];
  for (const v of r.volumes.slice(0, MAX_VOLUMES)) {
    const o = v && typeof v === "object" ? (v as Record<string, unknown>) : {};
    const size = num(o.sizeMb);
    if (typeof o.name === "string" && V19_VOLUME_RE.test(o.name) && size !== null) volumes.push({ name: o.name, sizeMb: size });
  }
  return { at, volumes, imagesMb, imagesUnusedMb: Math.min(imagesUnusedMb, imagesMb), buildCacheMb };
}

/** Which app disk (by slot) or database (by slug) a volume belongs to. */
export function volumeOwner(name: string): VolumeOwner | null {
  const m = /^v19-(disk|db)-(.+?)(-backups)?$/.exec(name);
  if (!m || !V19_VOLUME_RE.test(name)) return null;
  const backups = Boolean(m[3]);
  if (m[1] === "disk") return { kind: backups ? "app_disk_backups" : "app_disk", key: m[2] };
  return { kind: backups ? "database_backups" : "database", key: m[2] };
}

export interface StorageTotals { appDisksMb: number; appDiskBackupsMb: number; databasesMb: number; databaseBackupsMb: number; imagesMb: number; imagesUnusedMb: number; buildCacheMb: number }

export function storageTotals(s: ServerStorage): StorageTotals {
  const t: StorageTotals = { appDisksMb: 0, appDiskBackupsMb: 0, databasesMb: 0, databaseBackupsMb: 0, imagesMb: s.imagesMb, imagesUnusedMb: s.imagesUnusedMb, buildCacheMb: s.buildCacheMb };
  for (const v of s.volumes) {
    const o = volumeOwner(v.name);
    if (!o) continue;
    if (o.kind === "app_disk") t.appDisksMb += v.sizeMb;
    else if (o.kind === "app_disk_backups") t.appDiskBackupsMb += v.sizeMb;
    else if (o.kind === "database") t.databasesMb += v.sizeMb;
    else t.databaseBackupsMb += v.sizeMb;
  }
  return t;
}

/** One app environment's disk and backups on this server (by slot), or null when the server didn't report them. */
export function slotDiskUsage(s: ServerStorage | null, slot: string): { diskMb: number | null; backupsMb: number | null; at: string } | null {
  if (!s) return null;
  const disk = s.volumes.find((v) => v.name === `v19-disk-${slot}`);
  const backups = s.volumes.find((v) => v.name === `v19-disk-${slot}-backups`);
  if (!disk && !backups) return null;
  return { diskMb: disk?.sizeMb ?? null, backupsMb: backups?.sizeMb ?? null, at: s.at };
}

export function mbLabel(mb: number): string {
  if (mb >= 1024 * 1024) return `${(mb / (1024 * 1024)).toFixed(1)} TB`;
  if (mb >= 1024) return `${(mb / 1024).toFixed(mb >= 10 * 1024 ? 0 : 1)} GB`;
  return `${mb} MB`;
}

/** The largest uses, biggest first, as short phrases ("images 8.0 GB (2.1 GB unused)"). Zero-size uses are left out. */
export function biggestUses(t: StorageTotals, limit = 3): string[] {
  const parts: Array<[number, string]> = [
    [t.imagesMb, `images ${mbLabel(t.imagesMb)}${t.imagesUnusedMb ? ` (${mbLabel(t.imagesUnusedMb)} not used by any running app)` : ""}`],
    [t.buildCacheMb, `build cache ${mbLabel(t.buildCacheMb)}`],
    [t.databasesMb, `database data ${mbLabel(t.databasesMb)}`],
    [t.databaseBackupsMb, `database backups ${mbLabel(t.databaseBackupsMb)}`],
    [t.appDisksMb, `app disks ${mbLabel(t.appDisksMb)}`],
    [t.appDiskBackupsMb, `app disk backups ${mbLabel(t.appDiskBackupsMb)}`],
  ];
  return parts.filter(([mb]) => mb > 0).sort((a, b) => b[0] - a[0]).slice(0, limit).map(([, text]) => text);
}

export type DiskLevel = "ok" | "low" | "between";

/** low: fire; ok: resolve; between: keep whatever state it is in. Unknown totals never fire. */
export function diskLevel(usedMb: number, totalMb: number): DiskLevel | null {
  if (!(totalMb > 0) || usedMb < 0 || usedMb > totalMb * 1.01) return null;
  const pct = (usedMb / totalMb) * 100;
  const free = totalMb - usedMb;
  if (pct >= DISK_LOW_PERCENT || free < DISK_LOW_FREE_MB) return "low";
  if (pct < DISK_OK_PERCENT && free >= DISK_OK_FREE_MB) return "ok";
  return "between";
}

export function diskLowSummary(serverName: string, usedMb: number, totalMb: number, storage: ServerStorage | null): string {
  const pct = Math.round((usedMb / totalMb) * 100);
  const uses = storage ? biggestUses(storageTotals(storage)) : [];
  const deploys = "New deploys and backups can fail when it is full";
  return `Server ${serverName} disk is ${pct}% full (${mbLabel(Math.max(0, totalMb - usedMb))} free). ${uses.length ? `Biggest uses: ${uses.join(", ")}. ` : ""}${deploys}.`;
}

export function diskOkSummary(serverName: string, usedMb: number, totalMb: number): string {
  return `Server ${serverName} disk is back to ${Math.round((usedMb / totalMb) * 100)}% full (${mbLabel(Math.max(0, totalMb - usedMb))} free).`;
}
