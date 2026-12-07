import { describe, expect, it } from "vitest";
import { RELEASE_ADDRESSES_KEPT, releaseAddressCountdown, releaseAddressExpired, releaseAddressPlan, releaseAddressesToRetire, releaseAddressSlot, releaseAddressState, type ReleaseForAddress } from "@/lib/hosting/hostingReleaseAddress";

const local = `sha256:${"a".repeat(64)}`;
const digest = `ghcr.io/acme/web@sha256:${"b".repeat(64)}`;
const sha = "c".repeat(40);
const base: ReleaseForAddress = { kind: "release", status: "healthy", serverId: "srv_prod", image: "v19-build/web:x", builtImageId: null, buildMode: "dockerfile", dockerfilePath: "Dockerfile", commitSha: sha };
const app = { buildsOnServer: true, previewServerId: "srv_preview" };

describe("releaseAddressSlot", () => {
  it("is the same for the same release, every time", () => {
    expect(releaseAddressSlot("web", "cmabcdef1234567")).toBe("web-r-1234567");
    expect(releaseAddressSlot("web", "cmabcdef1234567")).toBe(releaseAddressSlot("web", "cmabcdef1234567"));
  });
  it("stays within the 48-character slot limit and has no doubled dash", () => {
    const slot = releaseAddressSlot(`${"a".repeat(37)}-long-name`, "cmzzzzzzzzzzzzz");
    expect(slot.length).toBeLessThanOrEqual(48);
    expect(slot).not.toContain("--");
  });
});

describe("releaseAddressPlan", () => {
  it("reuses the image the preview server already built", () => {
    expect(releaseAddressPlan({ ...base, serverId: "srv_preview", builtImageId: local }, app)).toEqual({ ok: true, buildMode: "image", image: local });
  });
  it("uses the digest-pinned image of a CI-built release", () => {
    expect(releaseAddressPlan({ ...base, buildMode: "image", image: digest }, app)).toEqual({ ok: true, buildMode: "image", image: digest });
  });
  it("builds the same commit with the same Dockerfile on another server", () => {
    expect(releaseAddressPlan({ ...base, builtImageId: local }, app)).toEqual({ ok: true, buildMode: "dockerfile", dockerfilePath: "Dockerfile" });
  });
  it("refuses what can't be copied faithfully", () => {
    expect(releaseAddressPlan({ ...base, buildMode: "image", image: "acme/web:latest" }, app)).toEqual({ ok: false, error: "release_cannot_be_copied" });
    expect(releaseAddressPlan({ ...base, commitSha: "main" }, app)).toEqual({ ok: false, error: "release_cannot_be_copied" });
    expect(releaseAddressPlan(base, { ...app, buildsOnServer: false })).toEqual({ ok: false, error: "release_cannot_be_copied" });
  });
  it("only copies a release that went live, with somewhere to run it", () => {
    expect(releaseAddressPlan(null, app)).toEqual({ ok: false, error: "release_not_found" });
    expect(releaseAddressPlan({ ...base, kind: "preview" }, app)).toEqual({ ok: false, error: "release_not_found" });
    expect(releaseAddressPlan({ ...base, status: "failed" }, app)).toEqual({ ok: false, error: "release_never_ran" });
    expect(releaseAddressPlan(base, { ...app, previewServerId: null })).toEqual({ ok: false, error: "no_preview_server" });
  });
});

describe("running time and retirement", () => {
  const opened = new Date("2026-12-07T10:00:00Z");
  it("stops after 24 hours", () => {
    expect(releaseAddressExpired(opened, new Date("2026-12-08T09:59:00Z"))).toBe(false);
    expect(releaseAddressExpired(opened, new Date("2026-12-08T10:00:00Z"))).toBe(true);
  });
  it("counts down in plain words", () => {
    expect(releaseAddressCountdown(opened, new Date("2026-12-07T10:00:00Z"))).toBe("Stops in 24 h");
    expect(releaseAddressCountdown(opened, new Date("2026-12-08T09:20:00Z"))).toBe("Stops in 40 min");
    expect(releaseAddressCountdown(opened, new Date("2026-12-08T09:59:30Z"))).toBe("Stops in under a minute");
  });
  it("keeps the newest few running", () => {
    const rows = [1, 2, 3, 4, 5].map((n) => ({ id: `r${n}`, removedAt: n === 2 ? new Date() : null }));
    expect(releaseAddressesToRetire(rows).map((r) => r.id)).toEqual(["r5"]);
    expect(RELEASE_ADDRESSES_KEPT).toBe(3);
  });
  it("says what the address is doing", () => {
    expect(releaseAddressState(null)).toBeNull();
    expect(releaseAddressState({ status: "building", removedAt: null })).toBe("starting");
    expect(releaseAddressState({ status: "healthy", removedAt: null })).toBe("live");
    expect(releaseAddressState({ status: "failed", removedAt: null })).toBe("failed");
    expect(releaseAddressState({ status: "healthy", removedAt: new Date() })).toBe("stopped");
  });
});
