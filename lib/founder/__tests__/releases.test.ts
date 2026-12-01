import { describe, expect, it } from "vitest";
import { installerPlatform, summarizeReleases, type RawRelease } from "../releases";

const now = new Date("2026-12-01T00:00:00Z");
const rel = (tag: string, at: string | null, assets: RawRelease["assets"], o: Partial<RawRelease> = {}): RawRelease => ({ tag_name: tag, draft: false, prerelease: false, published_at: at, html_url: `https://example.test/${tag}`, assets, ...o });
describe("releases", () => {
  it("classifies installers and ignores update archives and signatures", () => {
    expect(["V19_0.1.31_aarch64.dmg", "V19_0.1.31_x64_en-US.msi", "V19.AppImage", "V19.app.tar.gz", "V19.msi.sig", "latest.json"].map(installerPlatform)).toEqual(["Mac", "Windows", "Linux", null, null, null]);
  });
  it("summarises published desktop releases, newest first", () => {
    const s = summarizeReleases([
      rel("desktop-v0.1.30", "2026-11-20T00:00:00Z", [{ name: "a.dmg", download_count: 5 }, { name: "a.msi", download_count: 2 }, { name: "a.app.tar.gz", download_count: 99 }]),
      rel("desktop-v0.1.31", "2026-11-29T00:00:00Z", [{ name: "b.dmg", download_count: 3 }]),
      rel("desktop-v0.1.32", null, [], { draft: true }),
      rel("desktop-v0.1.10", "2026-09-01T00:00:00Z", [{ name: "c.exe", download_count: 10 }]),
      rel("cli-v1", "2026-11-30T00:00:00Z", [{ name: "x.dmg", download_count: 50 }]),
    ], now);
    expect(s.latest?.version).toBe("0.1.31");
    expect(s.daysSinceLatest).toBe(2);
    expect(s.releases30).toBe(2);
    expect(s.downloadsAllTime).toBe(20);
    expect(s.recent[1].byPlatform).toEqual([{ platform: "Mac", downloads: 5 }, { platform: "Windows", downloads: 2 }]);
  });
  it("is empty with nothing published", () => {
    expect(summarizeReleases([], now)).toEqual({ latest: null, daysSinceLatest: null, releases30: 0, downloadsAllTime: 0, recent: [] });
  });
});
