import { describe, expect, it } from "vitest";
import { biggestUses, diskLevel, diskLowSummary, diskOkSummary, parseStorage, slotDiskUsage, storageTotals, volumeOwner } from "../hostingStorage";
import { cleanFacts } from "../hostingKernel";
import { attentionItems } from "../hostingAttention";
import { DEFAULT_RULES, ruleEnabled, storedSettingsOf } from "../hostingAlerts";

const raw = {
  at: "2026-12-12T09:00:00Z",
  volumes: [
    { name: "v19-disk-acme-web-prod", sizeMb: 300 }, { name: "v19-disk-acme-web-prod-backups", sizeMb: 900 },
    { name: "v19-db-orders-7cce9e", sizeMb: 4000 }, { name: "v19-db-orders-7cce9e-backups", sizeMb: 2000 },
    { name: "someone-elses", sizeMb: 99999 }, { name: "v19-disk-BAD", sizeMb: 1 }, { name: "v19-disk-x", sizeMb: -1 },
  ],
  imagesMb: 8192, imagesUnusedMb: 9000, buildCacheMb: 1500,
};

describe("server storage", () => {
  it("keeps only V19's volumes and caps unused images at the total", () => {
    const s = parseStorage(raw)!;
    expect(s.volumes.map((v) => v.name)).toEqual(["v19-disk-acme-web-prod", "v19-disk-acme-web-prod-backups", "v19-db-orders-7cce9e", "v19-db-orders-7cce9e-backups"]);
    expect(s.imagesUnusedMb).toBe(8192);
    expect(parseStorage({ ...raw, at: "nope" })).toBeNull();
    expect(parseStorage(null)).toBeNull();
    expect(cleanFacts({ memoryMb: 1, storage: raw }).storage?.volumes).toHaveLength(4);
    expect(cleanFacts({ memoryMb: 1, storage: { bad: true } }).storage).toBeUndefined();
  });
  it("knows whose each volume is and adds them up", () => {
    expect(volumeOwner("v19-disk-acme-web-prod-backups")).toEqual({ kind: "app_disk_backups", key: "acme-web-prod" });
    expect(volumeOwner("v19-db-orders-7cce9e")).toEqual({ kind: "database", key: "orders-7cce9e" });
    expect(volumeOwner("other")).toBeNull();
    const t = storageTotals(parseStorage(raw)!);
    expect(t).toMatchObject({ appDisksMb: 300, appDiskBackupsMb: 900, databasesMb: 4000, databaseBackupsMb: 2000 });
    expect(biggestUses(t)).toEqual(["images 8.0 GB (8.0 GB not used by any running app)", "database data 3.9 GB", "database backups 2.0 GB"]);
    expect(slotDiskUsage(parseStorage(raw), "acme-web-prod")).toEqual({ diskMb: 300, backupsMb: 900, at: "2026-12-12T09:00:00.000Z" });
    expect(slotDiskUsage(parseStorage(raw), "nope")).toBeNull();
  });
  it("warns at 90% or under 2 GB free and clears under 85% with 3 GB free", () => {
    expect(diskLevel(90_000, 100_000)).toBe("low");
    expect(diskLevel(9_000, 10_000)).toBe("low");
    expect(diskLevel(12_000, 14_500)).toBe("between");
    expect(diskLevel(87_000, 100_000)).toBe("between");
    expect(diskLevel(80_000, 100_000)).toBe("ok");
    expect(diskLevel(1, 0)).toBeNull();
    expect(diskLowSummary("eu-1", 92_000, 100_000, parseStorage(raw))).toBe("Server eu-1 disk is 92% full (7.8 GB free). Biggest uses: images 8.0 GB (8.0 GB not used by any running app), database data 3.9 GB, database backups 2.0 GB. New deploys and backups can fail when it is full.");
    expect(diskOkSummary("eu-1", 80_000, 100_000)).toBe("Server eu-1 disk is back to 80% full (20 GB free).");
  });
  it("has its own alert rule, on by default", () => {
    expect(DEFAULT_RULES.diskLow).toBe(true);
    expect(ruleEnabled(storedSettingsOf({ rules: { diskLow: false } }).rules, "disk_low")).toBe(false);
  });
  it("names the biggest uses in Needs you", () => {
    const items = attentionItems({ servers: [{ id: "s1", name: "eu-1", health: "online", lastSeenAt: null, load: { diskUsedMb: 96_000, diskTotalMb: 100_000 }, facts: { storage: raw } }], apps: [] }, new Date());
    expect(items[0].detail).toMatch(/^Biggest uses: images 8.0 GB/);
  });
});
