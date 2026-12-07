/**
 * Desktop Release Manifest.
 *
 * Resolves the latest published Axiom Agent desktop release from GitHub
 * Releases. Returns a typed per-platform download manifest the /download
 * page reads from so the UI flips from "preview" to "available" the
 * moment CI publishes a tagged release.
 *
 * Honest about signing — each asset carries its own `signed` /
 * `notarized` flag based on whether the release CI had the cert secrets
 * available. The page surfaces a "one-time install friction" note per
 * platform when an asset is unsigned, never pretending it's signed.
 *
 * Caching: 60-second in-memory cache. The GitHub API endpoint is
 * unauthenticated (public repo), so rate limits are 60/hour per IP.
 */

import "server-only";
import { releaseApiHeaders, releaseHostLabel, releasePageUrl, releasesListUrl, resolveReleaseSource, type ReleaseSource } from "./releaseSource";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type DesktopPlatform = "macos-arm" | "macos-intel" | "windows-x64" | "linux-x64";

export interface DesktopAsset {
  platform: DesktopPlatform;
  fileName: string;
  downloadUrl: string;
  sizeBytes: number;
  contentType: string;
  /** GitHub-computed digest, normally `sha256:<hex>`, when published. */
  digest: string | null;
  /** Detached signature asset published beside the installer, when present. */
  signatureUrl: string | null;
  /** True when the asset was code-signed in CI (Apple Developer ID / Windows EV). */
  signed: boolean;
  /** Apple-only — true when notarytool stapled the binary. */
  notarized: boolean;
  /** Honest one-line install friction. */
  installFriction: string;
}

export interface DesktopReleaseManifest {
  /** Honest source — where the release was found ("github_release" or "forgejo_release" for V19 Code), "none" when no release yet. */
  source: "github_release" | "forgejo_release" | "none";
  /** Older published installers from the same bounded GitHub response. */
  previousReleases?: Array<{ tag: string; htmlUrl: string; publishedAt: string }>;
  /** Release tag (e.g. "desktop-v0.1.0"). */
  tag?: string;
  /** Public release page URL. */
  htmlUrl?: string;
  /** Release publish time. */
  publishedAt?: string;
  /** Per-platform availability — populated whether or not asset exists. */
  assets: Record<DesktopPlatform, DesktopAsset | null>;
  /** When false, the download page must stay in preview state. */
  hasAnyAsset: boolean;
  /** True when every platform has a signed + notarized asset. */
  allSignedAndNotarized: boolean;
  /** When fetched. */
  generatedAt: string;
  /** Optional note for the UI (rate limit, error, etc). */
  note?: string;
}

// ---------------------------------------------------------------------------
// Config
// ---------------------------------------------------------------------------

// The public repo where release binaries live. The main `visionxixlabs`
// repo is private; only release artefacts are mirrored here so the
// /download page can serve unauthenticated public downloads.
// The host is GitHub unless V19_DESKTOP_RELEASE_HOST points at V19 Code (./releaseSource).
const TAG_PREFIX = "desktop-";
const CACHE_MS   = 60_000;

// ---------------------------------------------------------------------------
// Cache
// ---------------------------------------------------------------------------

let cached: { manifest: DesktopReleaseManifest; fetchedAt: number } | null = null;

function emptyManifest(note?: string): DesktopReleaseManifest {
  return {
    source: "none",
    assets: {
      "macos-arm":   null,
      "macos-intel": null,
      "windows-x64": null,
      "linux-x64":   null,
    },
    hasAnyAsset: false,
    allSignedAndNotarized: false,
    generatedAt: new Date().toISOString(),
    note,
  };
}

// ---------------------------------------------------------------------------
// Platform classification per file name
// ---------------------------------------------------------------------------

function classifyAsset(name: string): DesktopPlatform | null {
  const n = name.toLowerCase();
  // The release workflow qualifies disk images for first-time installation.
  // Tauri updater archives are distributed through the updater manifest.
  if (n.endsWith(".dmg")) {
    if (/(aarch64|arm64)/.test(n)) return "macos-arm";
    if (/(x86_64|intel|x64)/.test(n)) return "macos-intel";
    if (!n.includes("aarch") && !n.includes("arm")) return "macos-arm"; // legacy ARM bundle
    return null;
  }
  if (/\.msi$/.test(n) || /\.exe$/.test(n))                                                                    return "windows-x64";
  if (/\.appimage$/.test(n) || /\.deb$/.test(n) || /\.rpm$/.test(n))                                            return "linux-x64";
  return null;
}

function frictionFor(platform: DesktopPlatform, signed: boolean, notarized: boolean): string {
  switch (platform) {
    case "macos-arm":
    case "macos-intel":
      if (signed && notarized) return "Signed with the Vision XIX Labs Apple Developer ID and notarized by Apple. Open the disk image and drag V19 to Applications.";
      if (signed)              return "Signed but not notarized — right-click → Open the first time.";
      // Missing attestation means "not confirmed", not "unsigned": never coach people around Gatekeeper for a build that may be notarized.
      return "Signing not yet confirmed in the release record. If macOS blocks the app, check the release notes and checksum before opening it.";
    case "windows-x64":
      if (signed) return "Code-signed for Windows. Double-click to install.";
      return "The direct installer is not Authenticode-signed, so SmartScreen may warn when it is opened by hand. Installs pushed by Intune or Configuration Manager are not affected, and the Microsoft Store edition is signed by Microsoft.";
    case "linux-x64":
      return "Make the downloaded AppImage executable, then open it. Alternatively, install the .deb or .rpm package.";
  }
}

// ---------------------------------------------------------------------------
// GitHub release fetch
// ---------------------------------------------------------------------------

interface GhAsset {
  name: string;
  browser_download_url: string;
  size: number;
  content_type?: string;
  digest?: string | null;
}

interface GhRelease {
  tag_name: string;
  html_url: string;
  published_at: string;
  prerelease: boolean;
  draft: boolean;
  assets: GhAsset[];
  body: string;
}

async function fetchLatestRelease(): Promise<DesktopReleaseManifest> {
  let source: ReleaseSource;
  try { source = resolveReleaseSource(); } catch (err) {
    return emptyManifest(`Release host setting is invalid (${err instanceof Error ? err.message : "invalid"}).`);
  }
  const host = releaseHostLabel(source);
  const url = releasesListUrl(source, false);
  let res: Response;
  try {
    res = await fetch(url, {
      signal: AbortSignal.timeout(15_000),
      headers: releaseApiHeaders(source, "axiom-release-manifest"),
      // Never use Next caching here — this is a server-side fetch with our
      // own 60s cache. Caching twice would lengthen propagation.
      cache: "no-store",
    });
  } catch (err) {
    return emptyManifest(`Unable to reach ${host}: ${String(err).slice(0, 120)}`);
  }

  if (!res.ok) {
    return emptyManifest(`${host} release lookup returned HTTP ${res.status}.`);
  }

  const releases = (await res.json().catch(() => null)) as GhRelease[] | null;
  if (!Array.isArray(releases)) {
    return emptyManifest(`${host} release lookup returned a non-array response.`);
  }

  const desktopReleases = releases.filter((r) =>
    r.tag_name?.startsWith(TAG_PREFIX) && !r.draft && !r.prerelease,
  );
  if (desktopReleases.length === 0) {
    return emptyManifest("No published desktop release yet. Tag a `desktop-v*` commit to publish.");
  }

  // GitHub's list order follows release creation metadata, which can differ
  // from publication order when CI mirrors multiple tags from the same source
  // history. Select explicitly so an older installer can never remain current
  // merely because it occupies array position zero.
  const latest = desktopReleases.reduce((current, candidate) => {
    const currentPublished = Date.parse(current.published_at);
    const candidatePublished = Date.parse(candidate.published_at);
    if (!Number.isFinite(candidatePublished)) return current;
    if (!Number.isFinite(currentPublished) || candidatePublished > currentPublished) return candidate;
    return current;
  });

  // Trust only explicit machine-readable attestations emitted after the
  // signing steps complete. Prose such as "signed when configured" is not
  // evidence and must never enable a signed/notarized badge.
  const body = latest.body?.toLowerCase() ?? "";
  const attested = (key: string) => new RegExp(`(?:^|\\n)${key}: true(?:\\n|$)`, "m").test(body);
  const signingByPlatform: Record<DesktopPlatform, { signed: boolean; notarized: boolean }> = {
    "macos-arm": {
      signed: attested("macos-artifact-signed"),
      notarized: attested("macos-artifact-notarized"),
    },
    "macos-intel": {
      signed: attested("macos-artifact-signed"),
      notarized: attested("macos-artifact-notarized"),
    },
    "windows-x64": {
      signed: attested("windows-artifact-signed"),
      notarized: false,
    },
    "linux-x64": {
      signed: attested("linux-artifact-signed"),
      notarized: false,
    },
  };

  const assets: DesktopReleaseManifest["assets"] = {
    "macos-arm":   null,
    "macos-intel": null,
    "windows-x64": null,
    "linux-x64":   null,
  };

  const releaseAssets = latest.assets ?? [];
  const signatureByInstaller = new Map(
    releaseAssets
      .filter((asset) => asset.name.toLowerCase().endsWith(".asc"))
      .map((asset) => [asset.name.slice(0, -4), asset.browser_download_url]),
  );

  const assetPreference = (platform: DesktopPlatform, fileName: string): number => {
    const name = fileName.toLowerCase();
    if (platform === "linux-x64") {
      if (name.endsWith(".appimage")) return 3;
      if (name.endsWith(".deb")) return 2;
      if (name.endsWith(".rpm")) return 1;
    }
    if (platform === "windows-x64") {
      if (name.endsWith(".msi")) return 2;
      if (name.endsWith(".exe")) return 1;
    }
    return 1;
  };

  for (const a of releaseAssets) {
    const platform = classifyAsset(a.name);
    if (!platform) continue;
    const current = assets[platform];
    if (current && assetPreference(platform, current.fileName) >= assetPreference(platform, a.name)) continue;
    const { signed, notarized } = signingByPlatform[platform];
    assets[platform] = {
      platform,
      fileName: a.name,
      downloadUrl: a.browser_download_url,
      sizeBytes: a.size,
      contentType: a.content_type || "application/octet-stream", // Forgejo omits it
      digest: a.digest ?? null,
      signatureUrl: signatureByInstaller.get(a.name) ?? null,
      signed,
      notarized,
      installFriction: frictionFor(platform, signed, notarized),
    };
  }

  const hasAnyAsset = Object.values(assets).some((a) => a !== null);
  // This aggregate is intentionally strict: missing platforms, unsigned Linux
  // artifacts, unsigned Windows installers, or unnotarized macOS bundles all
  // keep the global badge false. Per-platform badges remain available above.
  const allSignedAndNotarized = Object.values(assets).every(
    (a) => a !== null && a.signed && (!a.platform.startsWith("macos-") || a.notarized),
  );

  return {
    source: source.kind === "github" ? "github_release" : "forgejo_release",
    previousReleases: desktopReleases
      .filter(release => release.tag_name !== latest.tag_name && /^desktop-v\d+\.\d+\.\d+$/.test(release.tag_name) && Number.isFinite(Date.parse(release.published_at)) && (release.assets ?? []).some(asset => classifyAsset(asset.name) !== null))
      .sort((a, b) => Date.parse(b.published_at) - Date.parse(a.published_at))
      .slice(0, 10)
      .map(release => ({ tag: release.tag_name, htmlUrl: releasePageUrl(source, release.tag_name), publishedAt: release.published_at })),
    tag: latest.tag_name,
    htmlUrl: latest.html_url,
    publishedAt: latest.published_at,
    assets,
    hasAnyAsset,
    allSignedAndNotarized,
    generatedAt: new Date().toISOString(),
  };
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

export async function getDesktopReleaseManifest(): Promise<DesktopReleaseManifest> {
  const now = Date.now();
  if (cached && now - cached.fetchedAt < CACHE_MS) {
    return cached.manifest;
  }
  const manifest = await fetchLatestRelease();
  cached = { manifest, fetchedAt: now };
  return manifest;
}

/** Get the recommended asset for the operator's detected platform. */
export function pickPreferred(manifest: DesktopReleaseManifest, platform: DesktopPlatform): DesktopAsset | null {
  return manifest.assets[platform];
}

export const PLATFORM_LABEL: Record<DesktopPlatform, string> = {
  "macos-arm":   "macOS · Apple Silicon",
  "macos-intel": "macOS · Intel",
  "windows-x64": "Windows · x64",
  "linux-x64":   "Linux · x64",
};
