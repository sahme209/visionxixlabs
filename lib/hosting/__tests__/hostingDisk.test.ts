import { describe, expect, it } from "vitest";
import { checkDiskDelete, checkMountPath, describeDisk, diskDeleteOf, diskFor, diskJson, diskOf, disksToRemove, diskVolume, instancesWithDisk, validateDisk } from "@/lib/hosting/hostingDisk";

const free = { maxInstances: 1, gradualRollouts: false, canaryRunning: false };

describe("persistent disk settings", () => {
  it("accepts plain absolute folders and trims a trailing slash", () => {
    expect(checkMountPath("/data")).toEqual({ ok: true, value: "/data" });
    expect(checkMountPath(" /var/lib/app/ ")).toEqual({ ok: true, value: "/var/lib/app" });
  });

  it("refuses relative, odd or system folders", () => {
    for (const p of ["data", "/da ta", "/data/../etc", "/./data", "/data$x", `/${"a".repeat(130)}`, 5]) expect(checkMountPath(p)).toEqual({ ok: false, error: "disk_path_invalid" });
    for (const p of ["/", "//", "/etc", "/etc/app", "/usr/local", "/proc", "/var/run/x", "/dev"]) expect(checkMountPath(p)).toEqual({ ok: false, error: "disk_path_reserved" });
    expect(checkMountPath("/etcetera").ok).toBe(true);
  });

  it("switches off with an empty path and keeps no other setting", () => {
    expect(validateDisk({ mountPath: "" }, free)).toEqual({ ok: true, value: null });
    expect(validateDisk({ mountPath: "/data" }, free)).toEqual({ ok: true, value: { mountPath: "/data" } });
    expect(validateDisk(null, free)).toEqual({ ok: false, error: "disk_path_invalid" });
  });

  it("refuses a disk while an environment runs several copies or rolls out gradually", () => {
    expect(validateDisk({ mountPath: "/data" }, { ...free, maxInstances: 2 })).toEqual({ ok: false, error: "disk_needs_one_copy" });
    expect(validateDisk({ mountPath: "/data" }, { ...free, gradualRollouts: true })).toEqual({ ok: false, error: "disk_no_gradual_rollouts" });
    expect(validateDisk({ mountPath: "/data" }, { ...free, canaryRunning: true })).toEqual({ ok: false, error: "disk_canary_running" });
    // Switching off is always allowed.
    expect(validateDisk({ mountPath: "" }, { maxInstances: 3, gradualRollouts: true, canaryRunning: true }).ok).toBe(true);
  });

  it("round-trips through the routing JSON; switching on withdraws a deletion", () => {
    const at = new Date("2026-12-12T08:00:00Z");
    expect(diskOf(diskJson({ mountPath: "/data" }, at))).toEqual({ mountPath: "/data" });
    expect(diskDeleteOf(diskJson({ mountPath: "/data" }, at))).toBeNull();
    expect(diskDeleteOf(diskJson(null, at))).toEqual(at);
    expect(diskOf({ disk: { mountPath: "/etc" } })).toBeNull();
    expect(diskOf(null)).toBeNull();
  });

  it("deleting the files needs the disk off and the app's name", () => {
    expect(checkDiskDelete({ disk: { mountPath: "/data" } }, "web", "web")).toEqual({ ok: false, error: "disk_still_on" });
    expect(checkDiskDelete({}, "web", "Web")).toEqual({ ok: false, error: "disk_confirm_mismatch" });
    expect(checkDiskDelete({}, "web", " web ")).toEqual({ ok: true });
  });
});

describe("what the server receives", () => {
  it("gives releases the slot's own volume, never previews or uploads", () => {
    const d = { mountPath: "/data" };
    expect(diskFor(d, "web-prod", "release")).toEqual({ volume: "v19-disk-web-prod", mountPath: "/data" });
    for (const kind of ["preview", "upload", "snapshot"]) expect(diskFor(d, "web-prod", kind)).toBeNull();
    expect(diskFor(null, "web-prod", "release")).toBeNull();
    expect(diskVolume("Bad Slot")).toBeNull();
  });

  it("runs one copy with a disk", () => {
    expect(instancesWithDisk(4, { mountPath: "/data" })).toBe(1);
    expect(instancesWithDisk(4, null)).toBe(4);
    expect(instancesWithDisk(40, null)).toBe(10);
  });

  it("asks servers to remove volumes only for a recent deletion with the disk off", () => {
    const now = new Date("2026-12-12T08:00:00Z");
    const recent = { diskDelete: { requestedAt: "2026-12-11T08:00:00Z" } };
    expect(disksToRemove([{ routing: recent, slots: ["web-prod", "web-staging", "Bad Slot"] }], now)).toEqual(["v19-disk-web-prod", "v19-disk-web-staging"]);
    expect(disksToRemove([{ routing: { diskDelete: { requestedAt: "2026-12-01T08:00:00Z" } }, slots: ["web-prod"] }], now)).toEqual([]);
    expect(disksToRemove([{ routing: { ...recent, disk: { mountPath: "/data" } }, slots: ["web-prod"] }], now)).toEqual([]);
    expect(disksToRemove([{ routing: {}, slots: ["web-prod"] }], now)).toEqual([]);
  });

  it("describes the setting in plain words", () => {
    expect(describeDisk({ mountPath: "/data" })).toContain("/data");
    expect(describeDisk(null)).toBe("keeps no files across deploys");
  });
});
