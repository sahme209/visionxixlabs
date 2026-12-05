import { describe, expect, it } from "vitest";
import { gzipSync } from "node:zlib";
import { checkUpload, cleanUploadMessage, uploadLabel, uploadSlot, uploadsToRetire } from "../hostingUploads";
import { backupToken, backupsOf, connectionUrl, databaseServes, databaseSlug, maskedUrl, parseDatabaseReports, restoreOf, validateDatabaseInput } from "../hostingDatabases";
import { parseAnalytics, summarizeAnalytics } from "../hostingAnalytics";

function tarWith(name: string, body: string): Buffer {
  const header = Buffer.alloc(512);
  header.write(name, 0, "latin1");
  header.write("ustar\0", 257, "latin1");
  const data = Buffer.alloc(512);
  data.write(body, 0, "latin1");
  return Buffer.concat([header, data, Buffer.alloc(1024)]);
}

describe("folder uploads", () => {
  it("accepts a gzip'd tar and hashes it", () => {
    const gz = gzipSync(tarWith("Dockerfile", "FROM scratch"));
    const r = checkUpload(gz);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.sha256).toMatch(/^[0-9a-f]{64}$/);
  });
  it("refuses empty, non-gzip and non-tar uploads", () => {
    expect(checkUpload(Buffer.alloc(0))).toEqual({ ok: false, error: "upload_empty" });
    expect(checkUpload(Buffer.from("hello"))).toEqual({ ok: false, error: "upload_not_gzip" });
    expect(checkUpload(gzipSync(Buffer.alloc(2048)))).toEqual({ ok: false, error: "upload_not_tar" });
  });
  it("builds a slot within the 48-character limit", () => {
    const slot = uploadSlot("a".repeat(48), "cmABCDEF1234567");
    expect(slot.length).toBeLessThanOrEqual(48);
    expect(slot).toMatch(/^a+-u-[a-z0-9]{7}$/);
  });
  it("keeps only the newest live uploads", () => {
    const rows = Array.from({ length: 7 }, (_, i) => ({ id: `u${i}`, removedAt: i === 1 ? new Date() : null }));
    expect(uploadsToRetire(rows, 5).map((r) => r.id)).toEqual(["u6"]);
  });
  it("cleans messages and labels", () => {
    expect(cleanUploadMessage("  fix\nlogin \u0007 page ")).toBe("fix login page");
    expect(cleanUploadMessage("\u0001")).toBeNull();
    expect(uploadLabel(null, "abcdef0123456789")).toBe("folder abcdef012345");
  });
});

describe("databases", () => {
  it("validates input with sensible defaults", () => {
    const r = validateDatabaseInput({ name: "Orders DB", kind: "postgres", serverId: "srv_1" });
    expect(r).toEqual({ ok: true, value: { name: "Orders DB", kind: "postgres", serverId: "srv_1", environmentId: null, appIds: [], envVar: "DATABASE_URL", backupsEnabled: true, backupHourUtc: 3, backupKeep: 7 } });
    expect(validateDatabaseInput({ name: "x", kind: "redis", serverId: "s" })).toMatchObject({ ok: true, value: { envVar: "REDIS_URL" } });
    expect(validateDatabaseInput({ name: "x", kind: "mysql", serverId: "s" })).toEqual({ ok: false, error: "kind_invalid" });
    expect(validateDatabaseInput({ name: "x", kind: "redis", serverId: "s", envVar: "PORT" })).toEqual({ ok: false, error: "env_var_invalid" });
    expect(validateDatabaseInput({ name: "x", kind: "redis", serverId: "s", backupKeep: 31 })).toEqual({ ok: false, error: "backup_keep_invalid" });
  });
  it("makes container-safe slugs and URLs that hide the password on screen", () => {
    expect(databaseSlug("Orders DB!", "X7K2P9Q")).toBe("orders-db-x7k2p9");
    expect(connectionUrl("postgres", "orders-db-x7k2p9", "p@ss")).toBe("postgres://app:p%40ss@v19-db-orders-db-x7k2p9:5432/app");
    expect(connectionUrl("redis", "c", "pw")).toBe("redis://:pw@v19-db-c:6379");
    expect(maskedUrl("postgres", "c")).not.toContain("pw");
  });
  it("asks for a scheduled backup once its hour passed, and a requested one first", () => {
    const createdAt = new Date("2026-12-01T00:00:00Z");
    const base = { backupsEnabled: true, backupHourUtc: 3, lastBackupAt: null, backupRequestedAt: null, createdAt };
    expect(backupToken(base, new Date("2026-12-05T02:00:00Z"))).toBeNull();
    expect(backupToken(base, new Date("2026-12-05T04:00:00Z"))).toBe("d20261205");
    expect(backupToken({ ...base, lastBackupAt: new Date("2026-12-05T03:01:00Z") }, new Date("2026-12-05T04:00:00Z"))).toBeNull();
    const req = new Date("2026-12-05T05:00:00Z");
    expect(backupToken({ ...base, backupsEnabled: false, backupRequestedAt: req }, new Date("2026-12-05T05:00:01Z"))).toBe(`m${req.getTime()}`);
    expect(backupToken({ ...base, backupsEnabled: false }, new Date("2026-12-05T05:00:00Z"))).toBeNull();
  });
  it("reads restores, backups and agent reports defensively", () => {
    expect(restoreOf({ file: "orders-20261205.dump", requestedAt: "2026-12-05T00:00:00Z" })).toEqual({ token: `r${Date.parse("2026-12-05T00:00:00Z")}`, file: "orders-20261205.dump" });
    expect(restoreOf({ file: "../etc/passwd", requestedAt: "2026-12-05T00:00:00Z" })).toBeNull();
    expect(backupsOf([{ file: "a.dump", sizeBytes: 10, at: "2026-12-01T00:00:00Z" }, { file: "b.rdb", sizeBytes: 5, at: "2026-12-02T00:00:00Z" }, { file: "x.sh", sizeBytes: 1, at: "2026-12-03T00:00:00Z" }]).map((b) => b.file)).toEqual(["b.rdb", "a.dump"]);
    const [rep] = parseDatabaseReports([{ id: "db1", status: "running", backup: { token: "d20261205", ok: true, file: "a.dump" }, restore: { token: "bad", ok: true } }]);
    expect(rep).toMatchObject({ id: "db1", status: "running", backup: { token: "d20261205", ok: true, file: "a.dump" }, restore: null });
  });
  it("gives the URL only to releases of linked apps in the matching environment on the same server", () => {
    const db = { serverId: "s1", environmentId: "prod", appIds: ["a1"], status: "running" };
    expect(databaseServes(db, { serverId: "s1", appId: "a1", environmentId: "prod", kind: "release" })).toBe(true);
    expect(databaseServes(db, { serverId: "s1", appId: "a1", environmentId: "dev", kind: "release" })).toBe(false);
    expect(databaseServes(db, { serverId: "s1", appId: "a1", environmentId: "prod", kind: "preview" })).toBe(false);
    expect(databaseServes(db, { serverId: "s2", appId: "a1", environmentId: "prod", kind: "release" })).toBe(false);
    expect(databaseServes({ ...db, environmentId: null }, { serverId: "s1", appId: "a1", environmentId: "dev", kind: "release" })).toBe(true);
    expect(databaseServes({ ...db, status: "removing" }, { serverId: "s1", appId: "a1", environmentId: "prod", kind: "release" })).toBe(false);
  });
});

describe("web analytics", () => {
  it("keeps only well-formed samples and caps visitors at page views", () => {
    const parsed = parseAnalytics([
      { slot: "web-prod", pageViews: 4, visitors: 9, topPages: [{ path: "/", count: 3 }, { path: "nope", count: 1 }], referrers: [{ host: "Google.com", count: 2 }], devices: { desktop: 3, watch: 1 }, browsers: { Chrome: 4 }, os: { macOS: 4 } },
      { slot: "BAD SLOT", pageViews: 1, visitors: 1 },
    ]);
    expect(parsed).toHaveLength(1);
    expect(parsed[0]).toMatchObject({ visitors: 4, topPages: [{ path: "/", count: 3 }], referrers: [{ host: "google.com", count: 2 }], devices: { desktop: 3 } });
  });
  it("summarizes totals, change and hourly series", () => {
    const now = new Date("2026-12-05T12:30:00Z");
    const row = (hoursAgo: number, pv: number, v: number) => ({ at: new Date(now.getTime() - hoursAgo * 3_600_000), pageViews: pv, visitors: v, topPages: [{ path: "/", count: pv }], referrers: [], devices: { desktop: pv }, browsers: {}, os: {} });
    const s = summarizeAnalytics([row(1, 10, 4), row(2, 6, 2)], [row(30, 8, 3)], "24h", now);
    expect(s).toMatchObject({ pageViews: 16, visitors: 6, viewsPerVisitor: 2.7, pageViewsChange: 100, visitorsChange: 100 });
    expect(s.series).toHaveLength(24);
    expect(s.series.reduce((a, b) => a + b.pageViews, 0)).toBe(16);
    expect(s.topPages).toEqual([{ name: "/", count: 16 }]);
    expect(summarizeAnalytics([], [], "7d", now).pageViewsChange).toBeNull();
  });
});
