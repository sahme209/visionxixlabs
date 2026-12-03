import { describe, expect, it } from "vitest";
import {
  compareVersions, decideDesktopUpdate, parseRolloutFile, pickUpdateAsset, rolloutBucket, rolloutState,
  type FeedRelease, type UpdateDecisionInput,
} from "../updateRollout";

const BASE = "https://github.com/sahme209/axiom-releases/releases/download";
function release(version: string, publishedAt: string): FeedRelease {
  const names = [
    `V19_${version}_aarch64.dmg`, `V19_${version}_aarch64.app.tar.gz`, `V19_${version}_aarch64.app.tar.gz.sig`,
    `V19_${version}_x64.app.tar.gz`, `V19_${version}_x64.app.tar.gz.sig`,
    `V19_${version}_x64-setup.exe`, `V19_${version}_x64-setup.exe.sig`, `V19_${version}_x64_en-US.msi`, `V19_${version}_x64_en-US.msi.sig`,
    `V19_${version}_amd64.AppImage`, `V19_${version}_amd64.AppImage.sig`, `V19_${version}_amd64.deb`,
  ];
  return { version, publishedAt, htmlUrl: `https://github.com/sahme209/axiom-releases/releases/tag/desktop-v${version}`, assets: names.map((name) => ({ name, url: `${BASE}/desktop-v${version}/${name}` })) };
}

const NOW = new Date("2026-12-10T12:00:00Z");
const hoursAgo = (h: number) => new Date(NOW.getTime() - h * 3_600_000).toISOString();
const releases = [release("0.1.36", hoursAgo(2)), release("0.1.35", hoursAgo(200)), release("0.1.34", hoursAgo(400))];

function input(over: Partial<UpdateDecisionInput> = {}): UpdateDecisionInput {
  return { installed: "0.1.34", target: "darwin", arch: "aarch64", bundle: "app", installId: null, intent: "update", releases, overrides: {}, now: NOW, ...over };
}

/** An install id whose bucket for the version is below / at-or-above the given percentage. */
function installIdWithBucket(version: string, test: (b: number) => boolean): string {
  for (let i = 0; i < 10_000; i++) {
    const id = `install-${String(i).padStart(10, "0")}`;
    if (test(rolloutBucket(id, version))) return id;
  }
  throw new Error("no id");
}

describe("versions and buckets", () => {
  it("compares numerically", () => {
    expect(compareVersions("0.1.10", "0.1.9")).toBeGreaterThan(0);
    expect(compareVersions("1.0.0", "0.9.99")).toBeGreaterThan(0);
    expect(compareVersions("0.1.3", "0.1.3")).toBe(0);
  });
  it("gives a stable bucket per install and version", () => {
    expect(rolloutBucket("abcdefabcdefabcdef", "0.1.36")).toBe(rolloutBucket("abcdefabcdefabcdef", "0.1.36"));
    const b = rolloutBucket("abcdefabcdefabcdef", "0.1.36");
    expect(b).toBeGreaterThanOrEqual(0);
    expect(b).toBeLessThan(100);
  });
});

describe("rollout state", () => {
  it("follows the 10 / 50 / 100 schedule by release age", () => {
    expect(rolloutState({ version: "0.1.36", publishedAt: hoursAgo(1) }, {}, NOW)).toMatchObject({ percent: 10, mode: "schedule", nextStepPercent: 50 });
    expect(rolloutState({ version: "0.1.36", publishedAt: hoursAgo(30) }, {}, NOW)).toMatchObject({ percent: 50, nextStepPercent: 100 });
    expect(rolloutState({ version: "0.1.36", publishedAt: hoursAgo(80) }, {}, NOW)).toMatchObject({ percent: 100, nextStepAt: null });
  });
  it("applies a fixed percentage, and pause or pull stops new installs", () => {
    expect(rolloutState({ version: "0.1.36", publishedAt: hoursAgo(1) }, { "0.1.36": { percent: 100 } }, NOW)).toMatchObject({ percent: 100, mode: "fixed" });
    expect(rolloutState({ version: "0.1.36", publishedAt: hoursAgo(80) }, { "0.1.36": { status: "paused", reason: "crash on launch" } }, NOW)).toMatchObject({ percent: 0, status: "paused", reason: "crash on launch" });
  });
});

describe("update decision", () => {
  it("offers the newest fully released version to an install outside the staged bucket", () => {
    const id = installIdWithBucket("0.1.36", (b) => b >= 10);
    const d = decideDesktopUpdate(input({ installId: id }));
    expect(d.kind).toBe("update");
    if (d.kind === "update") {
      expect(d.release.version).toBe("0.1.35");
      expect(d.asset.name).toBe("V19_0.1.35_aarch64.app.tar.gz");
      expect(d.signature.name).toBe("V19_0.1.35_aarch64.app.tar.gz.sig");
    }
  });
  it("offers the staged version to an install inside the bucket", () => {
    const id = installIdWithBucket("0.1.36", (b) => b < 10);
    const d = decideDesktopUpdate(input({ installId: id }));
    expect(d.kind === "update" && d.release.version).toBe("0.1.36");
  });
  it("without an install id only fully released versions are offered", () => {
    const d = decideDesktopUpdate(input({ installed: "0.1.35" }));
    expect(d.kind).toBe("none");
  });
  it("never offers a paused release", () => {
    const id = installIdWithBucket("0.1.36", (b) => b < 10);
    const d = decideDesktopUpdate(input({ installed: "0.1.35", installId: id, overrides: { "0.1.36": { status: "paused" } } }));
    expect(d.kind).toBe("none");
  });
  it("moves installs off a pulled release to the newest release everyone has", () => {
    const d = decideDesktopUpdate(input({ installed: "0.1.36", overrides: { "0.1.36": { status: "pulled", reason: "sign-in loop" } } }));
    expect(d.kind).toBe("rollback");
    if (d.kind === "rollback") {
      expect(d.release.version).toBe("0.1.35");
      expect(d.reason).toContain("sign-in loop");
    }
  });
  it("goes back one version when the person asks", () => {
    const d = decideDesktopUpdate(input({ installed: "0.1.35", intent: "rollback", bundle: "nsis", target: "windows", arch: "x86_64" }));
    expect(d.kind === "rollback" && d.asset.name).toBe("V19_0.1.34_x64-setup.exe");
  });
  it("skips a pulled release when going back", () => {
    const d = decideDesktopUpdate(input({ installed: "0.1.36", intent: "rollback", overrides: { "0.1.35": { status: "pulled" } } }));
    expect(d.kind === "rollback" && d.release.version).toBe("0.1.34");
  });
  it("has nothing to go back to below the first release with update files", () => {
    expect(decideDesktopUpdate(input({ installed: "0.1.34", intent: "rollback" })).kind).toBe("none");
  });
  it("is up to date on the newest version", () => {
    const id = installIdWithBucket("0.1.36", (b) => b < 10);
    expect(decideDesktopUpdate(input({ installed: "0.1.36", installId: id })).kind).toBe("none");
  });
});

describe("update packages", () => {
  const r = release("0.1.36", hoursAgo(1));
  it("matches architecture and package kind", () => {
    expect(pickUpdateAsset(r, "darwin", "x86_64", "app")?.asset.name).toBe("V19_0.1.36_x64.app.tar.gz");
    expect(pickUpdateAsset(r, "windows", "x86_64", "msi")?.asset.name).toBe("V19_0.1.36_x64_en-US.msi");
    expect(pickUpdateAsset(r, "linux", "x86_64", "appimage")?.asset.name).toBe("V19_0.1.36_amd64.AppImage");
  });
  it("refuses a package without its signature and a mismatched platform", () => {
    expect(pickUpdateAsset(r, "linux", "x86_64", "deb")).toBeNull();
    expect(pickUpdateAsset(r, "windows", "x86_64", "app")).toBeNull();
    expect(pickUpdateAsset(r, "darwin", "riscv64", "app")).toBeNull();
  });
});

describe("rollout file", () => {
  it("keeps only well-formed entries", () => {
    const f = parseRolloutFile({ schema: "v19.desktop-update-rollout/1", releases: { "0.1.36": { status: "pulled", percent: 250 }, "latest": { status: "pulled" }, "0.1.35": "bad" } });
    expect(f.releases).toEqual({ "0.1.36": { status: "pulled", percent: 100 } });
  });
  it("treats an unknown schema as no overrides", () => {
    expect(parseRolloutFile({ schema: "other", releases: { "0.1.36": { status: "pulled" } } }).releases).toEqual({});
  });
});
