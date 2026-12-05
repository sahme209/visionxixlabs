import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  assetDownloadPrefix, rawFileUrl, releaseApiHeaders, releasePageUrl, releasesListUrl, resolveReleaseSource,
} from "../releaseSource";

vi.mock("server-only", () => ({}));

describe("desktop release source", () => {
  it("defaults to GitHub with the existing owner and repository", () => {
    const s = resolveReleaseSource({});
    expect(s).toMatchObject({ kind: "github", owner: "sahme209", repo: "axiom-releases" });
    expect(releasesListUrl(s)).toBe("https://api.github.com/repos/sahme209/axiom-releases/releases?per_page=30");
    // The download manifest keeps its original bare URL (the compiled journey gate matches it exactly).
    expect(releasesListUrl(s, false)).toBe("https://api.github.com/repos/sahme209/axiom-releases/releases");
    expect(rawFileUrl(s, "rollout/desktop-updates.json")).toBe("https://api.github.com/repos/sahme209/axiom-releases/contents/rollout/desktop-updates.json");
    expect(assetDownloadPrefix(s)).toBe("https://github.com/sahme209/axiom-releases/releases/download/");
    expect(releaseApiHeaders(s, "ua", "t", true)).toEqual({ "User-Agent": "ua", Accept: "application/vnd.github.raw+json", Authorization: "Bearer t" });
  });

  it("reads releases from V19 Code when V19_DESKTOP_RELEASE_HOST is set", () => {
    const s = resolveReleaseSource({ V19_DESKTOP_RELEASE_HOST: "https://code.visionxixlabs.com/", AXIOM_DESKTOP_REPO_OWNER: "v19", AXIOM_DESKTOP_REPO_NAME: "releases" });
    expect(s).toMatchObject({ kind: "forgejo", apiBase: "https://code.visionxixlabs.com/api/v1", webBase: "https://code.visionxixlabs.com" });
    expect(releasesListUrl(s)).toBe("https://code.visionxixlabs.com/api/v1/repos/v19/releases/releases?limit=30");
    expect(releasesListUrl(s, false)).toBe("https://code.visionxixlabs.com/api/v1/repos/v19/releases/releases?limit=30");
    expect(rawFileUrl(s, "rollout/desktop-updates.json")).toBe("https://code.visionxixlabs.com/api/v1/repos/v19/releases/raw/rollout/desktop-updates.json");
    expect(releasePageUrl(s, "desktop-v1.2.3")).toBe("https://code.visionxixlabs.com/v19/releases/releases/tag/desktop-v1.2.3");
    expect(assetDownloadPrefix(s)).toBe("https://code.visionxixlabs.com/v19/releases/releases/download/");
    expect(releaseApiHeaders(s, "ua", "t")).toEqual({ "User-Agent": "ua", Accept: "application/json", Authorization: "token t" });
  });

  it("keeps a sub-path install of the forge", () => {
    const s = resolveReleaseSource({ V19_DESKTOP_RELEASE_HOST: "https://example.test/forge" });
    expect(s.apiBase).toBe("https://example.test/forge/api/v1");
  });

  it("treats 'github' and github.com as GitHub", () => {
    expect(resolveReleaseSource({ V19_DESKTOP_RELEASE_HOST: "github" }).kind).toBe("github");
    expect(resolveReleaseSource({ V19_DESKTOP_RELEASE_HOST: "https://github.com" }).kind).toBe("github");
  });

  it.each([
    ["http://code.example.test", "release_host_not_https"],
    ["not a url", "release_host_invalid"],
    ["https://user:pw@code.example.test", "release_host_invalid"],
    ["https://code.example.test/?x=1", "release_host_invalid"],
  ])("refuses an unsafe host %s", (host, code) => {
    expect(() => resolveReleaseSource({ V19_DESKTOP_RELEASE_HOST: host })).toThrow(code);
  });

  it("allows plain http only on the local machine", () => {
    expect(resolveReleaseSource({ V19_DESKTOP_RELEASE_HOST: "http://localhost:3000" }).kind).toBe("forgejo");
  });

  it("refuses repository names that could change the path", () => {
    expect(() => resolveReleaseSource({ AXIOM_DESKTOP_REPO_NAME: "../x" })).toThrow("release_repo_name_invalid");
    expect(() => resolveReleaseSource({ AXIOM_DESKTOP_REPO_OWNER: "a/b" })).toThrow("release_repo_name_invalid");
  });
});

describe("release manifest and update feed on V19 Code", () => {
  const forgejoRelease = {
    tag_name: "desktop-v0.2.0",
    html_url: "https://code.example.test/v19/releases/releases/tag/desktop-v0.2.0",
    published_at: "2026-12-05T12:00:00Z",
    prerelease: false,
    draft: false,
    body: "",
    // Forgejo assets carry no content_type or digest.
    assets: [{ name: "V19_0.2.0_amd64.AppImage", size: 10, browser_download_url: "https://code.example.test/v19/releases/releases/download/desktop-v0.2.0/V19_0.2.0_amd64.AppImage" }],
  };

  beforeEach(() => {
    vi.resetModules();
    vi.stubGlobal("fetch", vi.fn());
    vi.stubEnv("V19_DESKTOP_RELEASE_HOST", "https://code.example.test");
    vi.stubEnv("AXIOM_DESKTOP_REPO_OWNER", "v19");
    vi.stubEnv("AXIOM_DESKTOP_REPO_NAME", "releases");
  });
  afterEach(() => { vi.unstubAllEnvs(); });

  it("builds the download manifest from Forgejo's release list", async () => {
    vi.mocked(fetch).mockResolvedValue(new Response(JSON.stringify([forgejoRelease]), { status: 200 }));
    const { getDesktopReleaseManifest } = await import("../releaseManifest");
    const manifest = await getDesktopReleaseManifest();
    expect(vi.mocked(fetch).mock.calls[0][0]).toBe("https://code.example.test/api/v1/repos/v19/releases/releases?limit=30");
    expect(manifest.source).toBe("forgejo_release");
    expect(manifest.assets["linux-x64"]).toMatchObject({ contentType: "application/octet-stream", digest: null });
  });

  it("says V19 Code, not GitHub, when the lookup fails", async () => {
    vi.mocked(fetch).mockResolvedValue(new Response("no", { status: 502 }));
    const { getDesktopReleaseManifest } = await import("../releaseManifest");
    expect((await getDesktopReleaseManifest()).note).toBe("V19 Code release lookup returned HTTP 502.");
  });

  it("reports an invalid host setting instead of falling back to GitHub", async () => {
    vi.stubEnv("V19_DESKTOP_RELEASE_HOST", "http://code.example.test");
    const { getDesktopReleaseManifest } = await import("../releaseManifest");
    const manifest = await getDesktopReleaseManifest();
    expect(manifest.source).toBe("none");
    expect(manifest.note).toContain("release_host_not_https");
    expect(fetch).not.toHaveBeenCalled();
  });

  it("update feed reads releases, rollout file and signatures from V19 Code only", async () => {
    vi.mocked(fetch)
      .mockResolvedValueOnce(new Response(JSON.stringify([forgejoRelease]), { status: 200 }))
      .mockResolvedValueOnce(new Response("not found", { status: 404 }))
      .mockResolvedValueOnce(new Response("c2lnbmF0dXJl", { status: 200 }));
    const feed = await import("../updateFeed");
    feed.resetUpdateFeedCache();
    const releases = await feed.readFeedReleases();
    expect(releases[0].version).toBe("0.2.0");
    await feed.readRolloutFile();
    expect(vi.mocked(fetch).mock.calls[1][0]).toBe("https://code.example.test/api/v1/repos/v19/releases/raw/rollout/desktop-updates.json");
    await expect(feed.readUpdateSignature("https://github.com/sahme209/axiom-releases/releases/download/x/y.sig")).rejects.toThrow("signature_url_refused");
    expect(await feed.readUpdateSignature("https://code.example.test/v19/releases/releases/download/desktop-v0.2.0/V19.AppImage.sig")).toBe("c2lnbmF0dXJl");
  });
});
