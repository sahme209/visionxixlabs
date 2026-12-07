/**
 * Desktop in-app update feed (I/O boundary).
 *
 * Reads the published desktop releases and the rollout overrides from the public release
 * repository (GitHub by default, or V19 Code via V19_DESKTOP_RELEASE_HOST; see ./releaseSource), and the detached update signature for the chosen package. Everything is cached for a
 * minute, signatures for as long as the process lives (published assets never change).
 * Decisions live in ./updateRollout (pure).
 */

import "server-only";
import { parseRolloutFile, type FeedRelease, type RolloutFile } from "./updateRollout";
import { assetDownloadPrefix, rawFileUrl, releaseApiHeaders, releasesListUrl, resolveReleaseSource } from "./releaseSource";

/** Path of the rollout overrides inside the release repository's default branch. */
export const ROLLOUT_FILE_PATH = "rollout/desktop-updates.json";
const CACHE_MS = 60_000;
const TAG_RE = /^desktop-v(\d+\.\d+\.\d+)$/;

interface GhRelease {
  tag_name: string; html_url: string; published_at: string | null; draft: boolean; prerelease: boolean;
  assets?: Array<{ name: string; browser_download_url: string }>;
}

let releasesCache: { at: number; value: FeedRelease[] } | null = null;
let rolloutCache: { at: number; value: RolloutFile } | null = null;
const signatureCache = new Map<string, string>();

const USER_AGENT = "v19-desktop-update-feed";
const readToken = () => process.env.AXIOM_DESKTOP_RELEASES_READ_TOKEN || undefined;

/** Published desktop releases, newest first. Throws when the release host cannot be read (the route answers 503). */
export async function readFeedReleases(now = Date.now()): Promise<FeedRelease[]> {
  if (releasesCache && now - releasesCache.at < CACHE_MS) return releasesCache.value;
  const source = resolveReleaseSource();
  const res = await fetch(releasesListUrl(source), {
    headers: releaseApiHeaders(source, USER_AGENT, readToken()), cache: "no-store", signal: AbortSignal.timeout(5_000),
  });
  if (!res.ok) throw new Error(`release_list_${res.status}`);
  const raw = (await res.json()) as GhRelease[];
  if (!Array.isArray(raw)) throw new Error("release_list_shape");
  const value = raw
    .filter((r) => !r.draft && !r.prerelease && r.published_at && TAG_RE.test(r.tag_name))
    .map((r) => ({
      version: (r.tag_name.match(TAG_RE) as RegExpMatchArray)[1],
      publishedAt: r.published_at as string,
      htmlUrl: r.html_url,
      assets: (r.assets ?? []).map((a) => ({ name: a.name, url: a.browser_download_url })),
    }));
  releasesCache = { at: now, value };
  return value;
}

/** Rollout overrides. A missing file means "no overrides": every release follows the schedule. */
export async function readRolloutFile(now = Date.now()): Promise<RolloutFile> {
  if (rolloutCache && now - rolloutCache.at < CACHE_MS) return rolloutCache.value;
  const source = resolveReleaseSource();
  const res = await fetch(rawFileUrl(source, ROLLOUT_FILE_PATH), {
    headers: releaseApiHeaders(source, USER_AGENT, readToken(), true), cache: "no-store", signal: AbortSignal.timeout(5_000),
  });
  let value: RolloutFile;
  if (res.status === 404) value = parseRolloutFile(null);
  else if (!res.ok) throw new Error(`rollout_file_${res.status}`); // never guess: an unreadable pause must not silently resume
  else value = parseRolloutFile(await res.json().catch(() => null));
  rolloutCache = { at: now, value };
  return value;
}

/** Text of a detached update signature (minisign, base64), at most 4 KB. */
export async function readUpdateSignature(url: string): Promise<string> {
  const cached = signatureCache.get(url);
  if (cached) return cached;
  if (!url.startsWith(assetDownloadPrefix(resolveReleaseSource()))) throw new Error("signature_url_refused");
  const res = await fetch(url, { headers: { "User-Agent": USER_AGENT }, cache: "no-store", signal: AbortSignal.timeout(5_000) });
  if (!res.ok) throw new Error(`signature_${res.status}`);
  const text = (await res.text()).trim();
  if (!text || text.length > 4096 || !/^[A-Za-z0-9+/=\r\n]+$/.test(text)) throw new Error("signature_shape");
  signatureCache.set(url, text);
  return text;
}

/** Test hook: forget cached releases and rollout overrides. */
export function resetUpdateFeedCache(): void {
  releasesCache = null; rolloutCache = null; signatureCache.clear();
}
