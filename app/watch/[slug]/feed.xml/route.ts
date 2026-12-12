/** GET /watch/<slug>/feed.xml — the page's incidents as an Atom feed (open, and resolved in the last 14 days). */
import { loadPublicWatchPage } from "@/lib/watch/watchStatusPage";
import { incidentAtomFeed } from "@/lib/watch/watchPageIncidents";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(req: Request, { params }: { params: Promise<{ slug: string }> }): Promise<Response> {
  const { slug } = await params;
  const page = await loadPublicWatchPage(slug).catch(() => null);
  if (!page) return new Response("Not found", { status: 404 });
  if (!page.incidents) return new Response("Incidents could not be read right now", { status: 503, headers: { "Retry-After": "60" } });
  const url = `${new URL(req.url).origin}/watch/${slug}`;
  const xml = incidentAtomFeed({ title: page.title, pageUrl: url, incidents: [...page.incidents.open, ...page.incidents.past], now: new Date(page.generatedAt) });
  return new Response(xml, { headers: { "Content-Type": "application/atom+xml; charset=utf-8", "Cache-Control": "public, max-age=60" } });
}
