/**
 * Changelog generation (pure). The public changelog combines three sources:
 *   1. curated highlights in lib/marketing/changelog.ts (with images and guide links);
 *   2. published desktop releases from the public release repository;
 *   3. merged pull requests that opt in with a customer-facing line in their description:
 *        Changelog: Deploy is now the main button on Deployments.
 *        Changelog (Desktop): Viewers see why a control is off.
 *
 * Only opted-in lines are published, so internal engineering PRs never reach the page.
 * Lines are plain text: Markdown, links, code spans and file paths are stripped or refused.
 */

export const CHANGELOG_AREAS = ["Desktop", "Website", "Cockpit", "Agents", "Integrations", "Plugins", "Security"] as const;
export type ChangelogArea = (typeof CHANGELOG_AREAS)[number];

export interface ChangelogLine { area: ChangelogArea | null; text: string }
export interface MergedPr { number: number; title: string; body: string | null; mergedAt: string | null; baseRef: string; authorType: string }
export interface PrChangelogItem { date: string; area: ChangelogArea | null; text: string; pr: number }
export interface DesktopReleaseItem { date: string; version: string; href: string }

const LINE = /^\s*(?:[-*]\s*)?changelog(?:\s*\(([A-Za-z]+)\))?\s*:\s*(.+?)\s*$/i;
const MAX_LINES_PER_PR = 5;
const MAX_TEXT = 220;

/** Plain-text clean-up; returns null when the line is not safe to publish as written. */
export function cleanChangelogText(raw: string): string | null {
  let t = raw
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "")          // images
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")         // links keep their text
    .replace(/[*_~]{1,3}([^*_~]+)[*_~]{1,3}/g, "$1") // emphasis
    .replace(/<[^>]*>/g, "")                        // html
    .replace(/\s+/g, " ")
    .trim();
  if (!t || /^(none|n\/a|-|no|skip)\.?$/i.test(t)) return null;
  // Code spans, file paths and URLs are engineering detail, not release notes.
  if (/`|https?:\/\/|\b[\w-]+\/[\w./-]+\.(?:ts|tsx|js|mjs|rs|py|sql|yml|yaml|json|md)\b/i.test(t)) return null;
  if (t.length > MAX_TEXT) t = `${t.slice(0, MAX_TEXT - 1).trimEnd()}…`;
  if (!/[.!?…]$/.test(t)) t = `${t}.`;
  return t[0]!.toUpperCase() + t.slice(1);
}

export function parseChangelogLines(body: string | null | undefined): ChangelogLine[] {
  if (!body) return [];
  const out: ChangelogLine[] = [];
  let inFence = false;
  for (const line of body.split(/\r?\n/)) {
    if (/^\s*```/.test(line)) { inFence = !inFence; continue; }
    if (inFence) continue;
    const m = LINE.exec(line);
    if (!m) continue;
    const areaRaw = m[1]?.toLowerCase();
    const area = areaRaw ? CHANGELOG_AREAS.find((a) => a.toLowerCase() === areaRaw) ?? null : null;
    if (areaRaw && !area) continue; // unknown area: refuse rather than guess
    const text = cleanChangelogText(m[2]!);
    if (text && !out.some((o) => o.text === text)) out.push({ area, text });
    if (out.length >= MAX_LINES_PER_PR) break;
  }
  return out;
}

/** Customer-facing items from merged PRs into main, newest first. Bots never publish. */
export function prChangelogItems(prs: readonly MergedPr[]): PrChangelogItem[] {
  const items: PrChangelogItem[] = [];
  for (const pr of prs) {
    if (!pr.mergedAt || pr.baseRef !== "main" || pr.authorType === "Bot") continue;
    const date = pr.mergedAt.slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;
    for (const l of parseChangelogLines(pr.body)) items.push({ date, area: l.area, text: l.text, pr: pr.number });
  }
  return items.sort((a, b) => (a.date === b.date ? b.pr - a.pr : a.date < b.date ? 1 : -1));
}

/** Desktop releases as dated items; only plain desktop-vX.Y.Z tags count. */
export function desktopReleaseItems(releases: readonly { tag: string; publishedAt: string; htmlUrl: string }[]): DesktopReleaseItem[] {
  const seen = new Set<string>();
  const out: DesktopReleaseItem[] = [];
  for (const r of releases) {
    const m = /^desktop-v(\d+\.\d+\.\d+)$/.exec(r.tag);
    const date = r.publishedAt?.slice(0, 10);
    if (!m || !date || !/^\d{4}-\d{2}-\d{2}$/.test(date) || seen.has(m[1]!)) continue;
    if (!r.htmlUrl.startsWith("https://github.com/")) continue;
    seen.add(m[1]!);
    out.push({ date, version: m[1]!, href: r.htmlUrl });
  }
  return out.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
}

/** All dates that have something to show, newest first. */
export function changelogDates(...lists: readonly (readonly { date: string }[])[]): string[] {
  return [...new Set(lists.flatMap((l) => l.map((x) => x.date)))].sort().reverse();
}

const xml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&apos;");

export interface FeedItem { id: string; date: string; title: string; summary: string; link: string }

/** Atom feed so customers can follow releases in a feed reader or chat integration. */
export function changelogAtom(siteUrl: string, items: readonly FeedItem[], now: Date): string {
  const sorted = [...items].sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0)).slice(0, 60);
  const updated = sorted[0] ? `${sorted[0].date}T12:00:00Z` : now.toISOString();
  const entries = sorted.map((i) => `  <entry>
    <id>${xml(`${siteUrl}/changelog#${i.id}`)}</id>
    <title>${xml(i.title)}</title>
    <link href="${xml(i.link)}"/>
    <updated>${i.date}T12:00:00Z</updated>
    <summary type="text">${xml(i.summary)}</summary>
  </entry>`).join("\n");
  return `<?xml version="1.0" encoding="utf-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <id>${xml(`${siteUrl}/changelog`)}</id>
  <title>What's new in V19</title>
  <link rel="self" href="${xml(`${siteUrl}/changelog/feed.xml`)}"/>
  <link href="${xml(`${siteUrl}/changelog`)}"/>
  <updated>${updated}</updated>
${entries}
</feed>
`;
}
