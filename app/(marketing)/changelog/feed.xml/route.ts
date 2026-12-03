import { SITE_URL } from "@/lib/seo";
import { CHANGELOG } from "@/lib/marketing/changelog";
import { changelogAtom, type FeedItem } from "@/lib/marketing/changelogFeed";
import { loadDesktopReleaseItems, loadMergedPrItems } from "@/lib/marketing/changelogSources.server";

export const revalidate = 3600;

/** Atom feed of the public changelog: curated highlights, desktop releases and opted-in PR lines. */
export async function GET() {
  const [prItems, releases] = await Promise.all([loadMergedPrItems(), loadDesktopReleaseItems()]);
  const items: FeedItem[] = [
    ...releases.map((r) => ({ id: `desktop-${r.version}`, date: r.date, title: `V19 desktop ${r.version}`, summary: "Published for macOS, Windows and Linux.", link: `${SITE_URL}/download` })),
    ...CHANGELOG.map((e) => ({ id: `${e.date}-${e.title.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`, date: e.date, title: e.title, summary: e.summary, link: `${SITE_URL}${e.href}` })),
    ...prItems.map((i, n) => ({ id: `pr-${i.pr}-${n}`, date: i.date, title: i.area ? `${i.area}: ${i.text}` : i.text, summary: i.text, link: `${SITE_URL}/changelog#${i.date}` })),
  ];
  return new Response(changelogAtom(SITE_URL, items, new Date()), { headers: { "content-type": "application/atom+xml; charset=utf-8", "cache-control": "public, max-age=300" } });
}
