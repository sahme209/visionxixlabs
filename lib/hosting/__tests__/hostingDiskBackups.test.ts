import { describe, expect, it } from "vitest";
import { agentDiskBackup, applyDiskReport, diskBackupsOf, diskBackupToken, diskRestoreOf, parseDiskReports } from "@/lib/hosting/hostingDiskBackups";
import { DEFAULT_DISK_BACKUPS } from "@/lib/hosting/hostingDisk";

const created = new Date("2026-12-10T00:00:00Z");
const row = { lastBackupAt: null as Date | null, backupRequestedAt: null as Date | null, createdAt: created, restoreRequest: null as unknown };

describe("which disk backup a server owes", () => {
  it("runs the daily backup once its UTC hour passed, once a day", () => {
    expect(diskBackupToken(row, DEFAULT_DISK_BACKUPS, new Date("2026-12-12T02:59:00Z"))).toBeNull();
    expect(diskBackupToken(row, DEFAULT_DISK_BACKUPS, new Date("2026-12-12T03:01:00Z"))).toBe("d20261212");
    expect(diskBackupToken({ ...row, lastBackupAt: new Date("2026-12-12T03:02:00Z") }, DEFAULT_DISK_BACKUPS, new Date("2026-12-12T09:00:00Z"))).toBeNull();
    expect(diskBackupToken(row, { ...DEFAULT_DISK_BACKUPS, hourUtc: 22 }, new Date("2026-12-12T09:00:00Z"))).toBeNull();
  });

  it("skips today's when the disk reached the server after the hour", () => {
    expect(diskBackupToken({ ...row, createdAt: new Date("2026-12-12T05:00:00Z") }, DEFAULT_DISK_BACKUPS, new Date("2026-12-12T09:00:00Z"))).toBeNull();
  });

  it("runs a backup asked for, even with daily backups off", () => {
    const asked = new Date("2026-12-12T09:00:00Z");
    expect(diskBackupToken({ ...row, backupRequestedAt: asked }, { ...DEFAULT_DISK_BACKUPS, enabled: false }, new Date("2026-12-12T09:01:00Z"))).toBe(`m${asked.getTime()}`);
    expect(diskBackupToken(row, { ...DEFAULT_DISK_BACKUPS, enabled: false }, new Date("2026-12-12T09:01:00Z"))).toBeNull();
  });

  it("sends the restore waiting, only for a plain backup file name", () => {
    expect(diskRestoreOf({ file: "web-prod-20261212-031500.tar.gz", requestedAt: "2026-12-12T09:00:00.000Z" })).toEqual({ token: `r${Date.parse("2026-12-12T09:00:00Z")}`, file: "web-prod-20261212-031500.tar.gz" });
    for (const file of ["../x.tar.gz", "a.dump", "a b.tar.gz", "/backups/a.tar.gz"]) expect(diskRestoreOf({ file, requestedAt: "2026-12-12T09:00:00Z" })).toBeNull();
    expect(diskRestoreOf({})).toBeNull();
    expect(diskRestoreOf(null)).toBeNull();
  });

  it("builds the server's entry with the number to keep", () => {
    expect(agentDiskBackup("web-prod", row, { enabled: true, hourUtc: 3, keep: 4 }, new Date("2026-12-12T04:00:00Z"))).toEqual({ slot: "web-prod", backup: { token: "d20261212", keep: 4 }, restore: null });
    expect(agentDiskBackup("Bad Slot", row, DEFAULT_DISK_BACKUPS, new Date())).toBeNull();
  });
});

describe("what a server reports", () => {
  it("keeps only well-formed reports and backup files", () => {
    const reps = parseDiskReports([
      { slot: "web-prod", backup: { token: "m123", ok: true, file: "web-prod-20261212-090000.tar.gz" }, backups: [{ file: "web-prod-20261212-090000.tar.gz", sizeBytes: 2048, at: "2026-12-12T09:00:00Z" }, { file: "../evil", sizeBytes: 1, at: "2026-12-12T09:00:00Z" }] },
      { slot: "web-prod", restore: { token: "r5", ok: false, error: "damaged\u0000" } },
      { slot: "Bad Slot", backups: [] },
      { slot: "web-staging" },
      "junk",
    ]);
    expect(reps).toHaveLength(2);
    expect(reps[0].backups).toEqual([{ file: "web-prod-20261212-090000.tar.gz", sizeBytes: 2048, at: "2026-12-12T09:00:00.000Z" }]);
    expect(reps[1].restore).toEqual({ token: "r5", ok: false, error: "damaged " });
    expect(parseDiskReports("x")).toEqual([]);
  });

  it("an empty list means none, newest first", () => {
    expect(parseDiskReports([{ slot: "web-prod", backups: [] }])[0].backups).toEqual([]);
    expect(diskBackupsOf([{ file: "a.tar.gz", sizeBytes: 1, at: "2026-12-11T00:00:00Z" }, { file: "b.tar.gz", sizeBytes: 1, at: "2026-12-12T00:00:00Z" }]).map((b) => b.file)).toEqual(["b.tar.gz", "a.tar.gz"]);
  });

  it("records a backup and settles a failed requested one", () => {
    const now = new Date("2026-12-12T09:00:00Z");
    expect(applyDiskReport({ restoreRequest: null }, { slot: "s", backups: null, backup: { token: "d20261212", ok: true, file: "s-1.tar.gz", error: null }, restore: null }, now).data).toEqual({ lastBackupAt: now, lastBackupError: null });
    expect(applyDiskReport({ restoreRequest: null }, { slot: "s", backups: null, backup: { token: "m1", ok: false, file: null, error: "no files yet" }, restore: null }, now).data).toEqual({ lastBackupError: "no files yet", backupRequestedAt: null });
  });

  it("settles only the restore that is waiting", () => {
    const now = new Date("2026-12-12T09:00:00Z");
    const waiting = { file: "s-1.tar.gz", requestedAt: "2026-12-12T08:59:00.000Z" };
    const token = `r${Date.parse(waiting.requestedAt)}`;
    const ok = applyDiskReport({ restoreRequest: waiting }, { slot: "s", backups: null, backup: null, restore: { token, ok: true, error: null } }, now);
    expect(ok.data).toEqual({ restoreRequest: {}, lastRestoreAt: now, lastRestoreError: null });
    expect(ok.restoreSettled).toEqual({ ok: true, file: "s-1.tar.gz", error: null });
    expect(applyDiskReport({ restoreRequest: waiting }, { slot: "s", backups: null, backup: null, restore: { token: "r1", ok: true, error: null } }, now)).toEqual({ data: {}, restoreSettled: null });
    expect(applyDiskReport({ restoreRequest: waiting }, { slot: "s", backups: null, backup: null, restore: { token, ok: false, error: null } }, now).data.lastRestoreError).toBe("the restore failed");
  });
});
