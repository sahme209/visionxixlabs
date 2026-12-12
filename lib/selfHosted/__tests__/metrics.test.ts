import { describe, expect, it } from "vitest";
import { newestBackup, renderMetrics, type MetricsFacts } from "../metrics";

const base: MetricsFacts = {
  version: "1.2.3", uptimeSeconds: 12.4, residentBytes: 1000, heapUsedBytes: 500,
  databaseUp: true, databaseLatencySeconds: 0.01, ready: true,
  migrations: { applied: 120, pending: 0, newerThanImage: 0 },
  egressLocked: false, egressRefused: null, lastBackupAt: null, lastBackupBytes: null,
};

describe("renderMetrics", () => {
  it("writes the core families", () => {
    const t = renderMetrics(base);
    expect(t).toContain('v19_build_info{version="1.2.3"} 1');
    expect(t).toContain("v19_ready 1");
    expect(t).toContain("v19_migrations_pending 0");
    expect(t).toContain("# TYPE v19_up gauge");
    expect(t.endsWith("\n")).toBe(true);
  });
  it("leaves out what it could not read, never 0", () => {
    const t = renderMetrics({ ...base, databaseUp: false, ready: false, databaseLatencySeconds: null, migrations: null });
    expect(t).toContain("v19_database_up 0");
    expect(t).not.toContain("v19_migrations_applied");
    expect(t).not.toContain("v19_database_latency_seconds");
    expect(t).not.toContain("v19_backup_last_success_timestamp_seconds");
    expect(t).not.toContain("v19_egress_refused_total");
  });
  it("escapes label values and skips non-finite samples", () => {
    const t = renderMetrics({ ...base, version: 'a"b\\c\nd', residentBytes: Number.NaN });
    expect(t).toContain('version="a\\"b\\\\c\\nd"');
    expect(t).not.toMatch(/^v19_process_resident_memory_bytes /m);
  });
  it("reports refusals as a counter and backups when known", () => {
    const t = renderMetrics({ ...base, egressLocked: true, egressRefused: 3, lastBackupAt: 1700000000, lastBackupBytes: 42 });
    expect(t).toContain("# TYPE v19_egress_refused_total counter");
    expect(t).toContain("v19_egress_refused_total 3");
    expect(t).toContain("v19_backup_last_success_timestamp_seconds 1700000000");
    expect(t).toContain("v19_backup_last_size_bytes 42");
  });
});

describe("newestBackup", () => {
  it("picks the newest valid manifest", () => {
    expect(newestBackup([
      { createdAt: "2026-12-10T02:17:00Z", bytes: 10 },
      { createdAt: "not a date", bytes: 99 },
      null,
      { createdAt: "2026-12-11T02:17:00Z", bytes: -1 },
    ])).toEqual({ at: Date.parse("2026-12-11T02:17:00Z") / 1000, bytes: null });
  });
  it("is null with nothing readable", () => {
    expect(newestBackup([{}, "x"])).toBeNull();
  });
});
