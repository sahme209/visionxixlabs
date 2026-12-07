import "server-only";
import { getDesktopReleaseManifest } from "@/lib/desktop/releaseManifest";
import { desktopReleaseItems, prChangelogItems, type DesktopReleaseItem, type MergedPr, type PrChangelogItem } from "./changelogFeed";

/**
 * IO boundary for the generated changelog. Reads the public source repository's merged PRs
 * (opt-in "Changelog:" lines only) and the published desktop releases. Failures return an
 * empty list so the curated changelog still renders.
 */
const SOURCE_REPO = process.env.CHANGELOG_SOURCE_REPO ?? "sahme209/visionxixlabs";
export const CHANGELOG_REVALIDATE_SECONDS = 3600;

interface GhPull { number: number; title: string; body: string | null; merged_at: string | null; base?: { ref?: string }; user?: { type?: string } }

export async function loadMergedPrItems(): Promise<PrChangelogItem[]> {
  if (!/^[\w.-]+\/[\w.-]+$/.test(SOURCE_REPO)) return [];
  const token = process.env.CHANGELOG_GITHUB_TOKEN;
  try {
    const res = await fetch(`https://api.github.com/repos/${SOURCE_REPO}/pulls?state=closed&base=main&sort=updated&direction=desc&per_page=100`, {
      signal: AbortSignal.timeout(15_000),
      headers: { Accept: "application/vnd.github+json", "User-Agent": "v19-changelog", "X-GitHub-Api-Version": "2022-11-28", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      next: { revalidate: CHANGELOG_REVALIDATE_SECONDS },
    });
    if (!res.ok) return [];
    const pulls = (await res.json()) as unknown;
    if (!Array.isArray(pulls)) return [];
    const prs: MergedPr[] = (pulls as GhPull[]).map((p) => ({ number: p.number, title: p.title, body: p.body, mergedAt: p.merged_at, baseRef: p.base?.ref ?? "", authorType: p.user?.type ?? "" }));
    return prChangelogItems(prs);
  } catch {
    return [];
  }
}

export async function loadDesktopReleaseItems(): Promise<DesktopReleaseItem[]> {
  try {
    const m = await getDesktopReleaseManifest();
    if (m.source !== "github_release" || !m.tag || !m.publishedAt || !m.htmlUrl) return [];
    return desktopReleaseItems([{ tag: m.tag, publishedAt: m.publishedAt, htmlUrl: m.htmlUrl }, ...(m.previousReleases ?? [])]);
  } catch {
    return [];
  }
}
