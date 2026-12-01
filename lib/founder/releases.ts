/**
 * V19's own releases (pure): turns the public desktop release list into what the founder needs to
 * know, which version customers get, how fresh it is and how many times each build was downloaded.
 */
export interface RawRelease {
  tag_name: string; draft: boolean; prerelease: boolean; published_at: string | null; html_url: string;
  assets: Array<{ name: string; download_count: number }>;
}

export type DownloadPlatform = "Mac" | "Windows" | "Linux" | "Other";
export interface ReleaseRow { version: string; publishedAt: string; url: string; downloads: number; byPlatform: Array<{ platform: DownloadPlatform; downloads: number }> }
export interface ReleaseSummary { latest: ReleaseRow | null; daysSinceLatest: number | null; releases30: number; downloadsAllTime: number; recent: ReleaseRow[] }

/** Platform from an installer file name. Update archives and signatures are not installers. */
export function installerPlatform(name: string): DownloadPlatform | null {
  const n = name.toLowerCase();
  if (n.endsWith(".sig") || n.endsWith(".json") || n.endsWith(".tar.gz") || n.endsWith(".sha256") || n.endsWith(".txt")) return null;
  if (n.endsWith(".dmg") || n.endsWith(".pkg")) return "Mac";
  if (n.endsWith(".msi") || n.endsWith(".exe") || n.endsWith(".msix")) return "Windows";
  if (n.endsWith(".appimage") || n.endsWith(".deb") || n.endsWith(".rpm")) return "Linux";
  return "Other";
}

const TAG_PREFIX = "desktop-v";

export function summarizeReleases(raw: RawRelease[], now: Date): ReleaseSummary {
  const rows: ReleaseRow[] = raw
    .filter((r) => !r.draft && !r.prerelease && r.published_at && r.tag_name.startsWith(TAG_PREFIX))
    .map((r) => {
      const by = new Map<DownloadPlatform, number>();
      for (const a of r.assets) { const p = installerPlatform(a.name); if (p) by.set(p, (by.get(p) ?? 0) + Math.max(0, a.download_count)); }
      const byPlatform = [...by.entries()].map(([platform, downloads]) => ({ platform, downloads })).sort((a, b) => b.downloads - a.downloads);
      return { version: r.tag_name.slice(TAG_PREFIX.length), publishedAt: r.published_at as string, url: r.html_url, downloads: byPlatform.reduce((t, p) => t + p.downloads, 0), byPlatform };
    })
    .sort((a, b) => Date.parse(b.publishedAt) - Date.parse(a.publishedAt));
  const latest = rows[0] ?? null;
  return {
    latest,
    daysSinceLatest: latest ? Math.max(0, Math.floor((now.getTime() - Date.parse(latest.publishedAt)) / 86_400_000)) : null,
    releases30: rows.filter((r) => now.getTime() - Date.parse(r.publishedAt) <= 30 * 86_400_000).length,
    downloadsAllTime: rows.reduce((t, r) => t + r.downloads, 0),
    recent: rows.slice(0, 6),
  };
}
