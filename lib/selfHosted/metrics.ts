/**
 * Prometheus metrics for a self-hosted V19 server (pure).
 *
 * Text exposition format 0.0.4. Only facts the server can read about itself: process, database,
 * migrations, egress lock, cron jobs it ran, backups it can see. Anything it could not read is left
 * out (never written as 0), so an alert on "absent" catches it.
 */

export interface MetricsFacts {
  readonly version: string | null;
  readonly uptimeSeconds: number;
  readonly residentBytes: number;
  readonly heapUsedBytes: number;
  readonly databaseUp: boolean;
  readonly databaseLatencySeconds: number | null;
  readonly ready: boolean;
  readonly migrations: { applied: number; pending: number | null; newerThanImage: number | null } | null;
  readonly egressLocked: boolean;
  readonly egressRefused: number | null;
  /** Newest successful backup manifest the server can see (V19_BACKUP_DIR), seconds since epoch. */
  readonly lastBackupAt: number | null;
  readonly lastBackupBytes: number | null;
  /** Newest off-site copy that was read back and matched (offsite.sh receipts), seconds since epoch. */
  readonly lastOffsiteAt?: number | null;
}

type Sample = { labels?: Record<string, string>; value: number };

function escapeLabel(v: string): string {
  return v.replace(/\\/g, "\\\\").replace(/\n/g, "\\n").replace(/"/g, '\\"');
}

function family(name: string, type: "gauge" | "counter", help: string, samples: Sample[]): string {
  const lines = [`# HELP ${name} ${help}`, `# TYPE ${name} ${type}`];
  for (const s of samples) {
    if (!Number.isFinite(s.value)) continue;
    const labels = s.labels && Object.keys(s.labels).length
      ? `{${Object.entries(s.labels).map(([k, v]) => `${k}="${escapeLabel(v)}"`).join(",")}}`
      : "";
    lines.push(`${name}${labels} ${s.value}`);
  }
  return lines.join("\n");
}

export function renderMetrics(f: MetricsFacts): string {
  const out: string[] = [
    family("v19_build_info", "gauge", "Version of this V19 server.", [{ labels: { version: f.version ?? "unknown" }, value: 1 }]),
    family("v19_up", "gauge", "The V19 process answers.", [{ value: 1 }]),
    family("v19_ready", "gauge", "This server would pass its readiness probe.", [{ value: f.ready ? 1 : 0 }]),
    family("v19_process_uptime_seconds", "gauge", "Seconds since the process started.", [{ value: Math.round(f.uptimeSeconds) }]),
    family("v19_process_resident_memory_bytes", "gauge", "Resident memory of the process.", [{ value: f.residentBytes }]),
    family("v19_process_heap_used_bytes", "gauge", "JavaScript heap in use.", [{ value: f.heapUsedBytes }]),
    family("v19_database_up", "gauge", "The database answered within 3 seconds.", [{ value: f.databaseUp ? 1 : 0 }]),
    family("v19_egress_locked", "gauge", "Outgoing calls are limited to the allowed hosts.", [{ value: f.egressLocked ? 1 : 0 }]),
  ];
  if (f.databaseLatencySeconds !== null) {
    out.push(family("v19_database_latency_seconds", "gauge", "Time the database took to answer the health query.", [{ value: f.databaseLatencySeconds }]));
  }
  if (f.migrations) {
    out.push(family("v19_migrations_applied", "gauge", "Database migrations applied.", [{ value: f.migrations.applied }]));
    if (f.migrations.pending !== null) out.push(family("v19_migrations_pending", "gauge", "Migrations in this image not yet applied.", [{ value: f.migrations.pending }]));
    if (f.migrations.newerThanImage !== null) out.push(family("v19_migrations_newer_than_image", "gauge", "Applied migrations this image does not know (an upgrade is under way).", [{ value: f.migrations.newerThanImage }]));
  }
  if (f.egressRefused !== null) {
    out.push(family("v19_egress_refused_total", "counter", "Outgoing calls refused by the egress lock since start.", [{ value: f.egressRefused }]));
  }
  if (f.lastBackupAt !== null) {
    out.push(family("v19_backup_last_success_timestamp_seconds", "gauge", "When the newest intact backup was taken.", [{ value: f.lastBackupAt }]));
    if (f.lastBackupBytes !== null) out.push(family("v19_backup_last_size_bytes", "gauge", "Size of the newest intact backup.", [{ value: f.lastBackupBytes }]));
  }
  if (f.lastOffsiteAt !== null && f.lastOffsiteAt !== undefined) {
    out.push(family("v19_backup_offsite_last_success_timestamp_seconds", "gauge", "When the newest off-site copy was read back and matched its backup.", [{ value: f.lastOffsiteAt }]));
  }
  return out.join("\n") + "\n";
}

/** Newest backup manifest from backup.sh (`<name>.manifest.json` with `createdAt` and `bytes`). */
export function newestBackup(manifests: ReadonlyArray<unknown>): { at: number; bytes: number | null } | null {
  let best: { at: number; bytes: number | null } | null = null;
  for (const m of manifests) {
    if (!m || typeof m !== "object") continue;
    const rec = m as Record<string, unknown>;
    const at = typeof rec.createdAt === "string" ? Date.parse(rec.createdAt) : NaN;
    if (!Number.isFinite(at)) continue;
    const bytes = typeof rec.bytes === "number" && rec.bytes >= 0 ? rec.bytes : null;
    if (!best || at / 1000 > best.at) best = { at: Math.floor(at / 1000), bytes };
  }
  return best;
}

/** Newest off-site receipt from offsite.sh (`<name>.offsite.json` with `verifiedAt`), seconds since epoch. */
export function newestOffsite(receipts: ReadonlyArray<unknown>): number | null {
  let best: number | null = null;
  for (const r of receipts) {
    if (!r || typeof r !== "object") continue;
    const rec = r as Record<string, unknown>;
    if (rec.format !== "v19.offsite/1") continue;
    const at = typeof rec.verifiedAt === "string" ? Date.parse(rec.verifiedAt) : NaN;
    if (!Number.isFinite(at)) continue;
    const s = Math.floor(at / 1000);
    if (best === null || s > best) best = s;
  }
  return best;
}
